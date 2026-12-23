// inject.js — 运行在页面主环境（MAIN world），由 content-core.js 以 <script src> 注入。
// 职责：
//  1. 从 X 前端代码里自动发现 GraphQL 接口编号（queryId），X 改版后能自动跟上
//  2. 带登录态分页读取 关注列表 / 粉丝列表 / 搜索结果（快速模式）
//  3. 调用 X 自己的关注 / 取关 / 资料 / 关系接口
//  4. 429 限流自动退避；接口编号过期自动重新发现；features 缺参按 X 的报错自动补齐
// 与 content 脚本通过 window.postMessage 通信（xfmc-c 进 / xfmc-p 出）。
(() => {
  if (window.__xfmcInjected) return;
  window.__xfmcInjected = true;

  const SRC_IN = 'xfmc-c'; // content -> page
  const SRC_OUT = 'xfmc-p'; // page -> content
  // X 网页版公开 Bearer（所有登录用户通用）；优先用从页面请求里捕获到的
  const FALLBACK_BEARER =
    'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  // 2026-10 时的接口编号兜底，找不到新的时才用
  const FALLBACK_QID = {
    Following: 'ath0FIohYC_c3Hj3SsxoCg',
    Followers: 'mIpxXzJfK+YT0OI0DYtm2Q',
    SearchTimeline: '10FM+pNmBb3OuJfcz83bEw',
    UserByScreenName: '3NqyR30qJ6tf4MV41C8VKw',
  };
  const LIST_RE = /\/graphql\/([^/]+)\/(Following|Followers)(?:\?|$)/;

  let bearer = null;
  let listTpl = null; // X 页面自己发过的 Following/Followers 请求（拿接口编号和参数模板）
  let respSeq = 0;
  let rateLimitedUntil = 0;
  const stopFlags = new Set(); // 每个任务一个停止标志
  const lists = new Map(); // 兜底滚动模式：userId -> Map(uid -> user)
  const lastPageEmpty = {};

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const post = (type, data = {}) => window.postMessage({ source: SRC_OUT, type, ...data }, location.origin);
  const getCookie = (k) => (document.cookie.match(new RegExp('(?:^|;\\s*)' + k + '=([^;]+)')) || [])[1];
  const newStop = () => {
    const s = { stopped: false };
    stopFlags.add(s);
    return s;
  };
  async function nap(ms, stop) {
    const end = Date.now() + ms;
    while (!stop.stopped && Date.now() < end) await sleep(Math.min(100, end - Date.now()));
  }

  // ---------- 捕获 X 自己的请求（只读，不改） ----------
  function readAuth(h) {
    if (!h) return;
    let v;
    if (h instanceof Headers) v = h.get('authorization');
    else if (Array.isArray(h)) v = (h.find(([k]) => String(k).toLowerCase() === 'authorization') || [])[1];
    else for (const k in h) if (k.toLowerCase() === 'authorization') v = h[k];
    if (v && /^Bearer /i.test(v)) bearer = v;
  }

  const origFetch = window.fetch;
  window.fetch = async function (input, init) {
    let url = '';
    try {
      url = typeof input === 'string' ? input : (input && input.url) || String(input);
      readAuth(init && init.headers);
      if (input instanceof Request) readAuth(input.headers);
    } catch {}
    const res = await origFetch.apply(this, arguments);
    try {
      if (LIST_RE.test(url)) {
        listTpl = url;
        if (res.status === 429) markRateLimited(res.headers.get('x-rate-limit-reset'));
        else res.clone().json().then((d) => handlePage(url, d)).catch(() => {});
      }
    } catch {}
    return res;
  };

  const XO = XMLHttpRequest.prototype.open;
  const XH = XMLHttpRequest.prototype.setRequestHeader;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.__xfmcUrl = String(u);
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) {
    if (String(k).toLowerCase() === 'authorization' && /^Bearer /i.test(v)) bearer = v;
    return XH.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    const url = this.__xfmcUrl;
    if (url && LIST_RE.test(url)) {
      listTpl = url;
      this.addEventListener('load', () => {
        try {
          if (this.status === 429) return markRateLimited(this.getResponseHeader('x-rate-limit-reset'));
          const d = this.responseType === 'json' ? this.response : JSON.parse(this.responseText);
          if (d) handlePage(url, d);
        } catch {}
      });
    }
    return XS.apply(this, arguments);
  };

  function markRateLimited(reset) {
    const t = Number(reset) * 1000;
    rateLimitedUntil = t > Date.now() ? Math.min(t, Date.now() + 15 * 60e3) : Date.now() + 60e3;
  }

  // ---------- 解析工具 ----------
  function varsOf(url) {
    try {
      return JSON.parse(new URL(url, location.origin).searchParams.get('variables') || '{}');
    } catch {
      return {};
    }
  }

  function collectUsers(o, out) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const x of o) collectUsers(x, out);
      return;
    }
    if (o.user_results && o.user_results.result) out.push(o.user_results.result);
    for (const k in o) collectUsers(o[k], out);
  }

  // 帖子正文里 @ 的用户（互粉需求方，xfollowing 的采集思路）
  function collectMentions(o, out) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) {
      for (const x of o) collectMentions(x, out);
      return;
    }
    if (Array.isArray(o.user_mentions)) for (const m of o.user_mentions) if (m && m.id_str) out.push(m);
    for (const k in o) collectMentions(o[k], out);
  }

  function bottomCursor(o) {
    if (!o || typeof o !== 'object') return null;
    if (Array.isArray(o)) {
      for (const x of o) {
        const c = bottomCursor(x);
        if (c) return c;
      }
      return null;
    }
    if (o.cursorType === 'Bottom' && o.value) return o.value;
    for (const k in o) {
      const c = bottomCursor(o[k]);
      if (c) return c;
    }
    return null;
  }

  function norm(r) {
    if (r && r.__typename === 'UserWithVisibilityResults' && r.user) r = r.user;
    if (!r || !r.rest_id) return null;
    const L = r.legacy || {};
    const C = r.core || {};
    const RP = r.relationship_perspectives || {};
    const RC = r.relationship_counts || {};
    let fb = RP.followed_by !== undefined ? RP.followed_by : L.followed_by;
    // 老版本数据结构里，X 只在“对方关注了你”时才返回 followed_by
    if (fb === undefined && (r.legacy || r.relationship_perspectives)) fb = false;
    const followers = typeof RC.followers === 'number' ? RC.followers : typeof L.followers_count === 'number' ? L.followers_count : null;
    return {
      id: String(r.rest_id),
      screen_name: C.screen_name || L.screen_name || '',
      name: C.name || L.name || '',
      avatar: (r.avatar && r.avatar.image_url) || L.profile_image_url_https || '',
      blue: !!r.is_blue_verified,
      verifiedType: (r.verification && r.verification.verified_type) || L.verified_type || '',
      followers,
      followedBy: fb === undefined || fb === null ? null : !!fb,
      interstitial: (r.profile_metadata && r.profile_metadata.profile_interstitial_type) || '',
      followingCount: typeof RC.following === 'number' ? RC.following : null,
      bio: String((r.profile_bio && r.profile_bio.description) || L.description || '').slice(0, 200),
    };
  }

  function addUsers(map, owner, data) {
    const raw = [];
    collectUsers(data, raw);
    let added = 0;
    for (const r of raw) {
      const u = norm(r);
      if (!u || u.id === owner) continue;
      const prev = map.get(u.id);
      if (!prev) added++;
      map.set(u.id, prev ? { ...prev, ...u, followedBy: prev.followedBy || u.followedBy } : u);
    }
    return { raw: raw.length, added };
  }

  // X 页面自己加载的数据（兜底滚动模式用）
  function handlePage(url, data) {
    const owner = varsOf(url).userId;
    if (!owner) return;
    if (!lists.has(owner)) lists.set(owner, new Map());
    const { raw } = addUsers(lists.get(owner), owner, data);
    lastPageEmpty[owner] = raw === 0;
    respSeq++;
  }

  // ---------- queryId 发现：X 的代码里写着 queryId:"xxx",operationName:"Following" ----------
  async function discoverQid(op) {
    const srcs = [...document.scripts].map((s) => s.src).filter((s) => /client-web/.test(s));
    for (const src of srcs) {
      try {
        const t = await (await origFetch(src)).text();
        const m = t.match(new RegExp('queryId:"([^"]+)",operationName:"' + op + '"'));
        if (m) return m[1];
      } catch {}
    }
    return null;
  }

  async function getQid(op, fresh) {
    const key = 'xfmc_qid_' + op;
    if (!fresh) {
      if (listTpl && (op === 'Following' || op === 'Followers')) {
        const m = listTpl.match(LIST_RE);
        if (m && m[2] === op) return m[1];
      }
      try {
        const c = localStorage.getItem(key);
        if (c) return c;
      } catch {}
    }
    const q = await discoverQid(op);
    if (q)
      try {
        localStorage.setItem(key, q);
      } catch {}
    return q || FALLBACK_QID[op] || null;
  }

  function apiHeaders() {
    return {
      authorization: bearer || FALLBACK_BEARER,
      'x-csrf-token': getCookie('ct0') || '',
      'x-twitter-auth-type': 'OAuth2Session',
      'x-twitter-active-user': 'yes',
      'x-twitter-client-language': document.documentElement.lang || 'en',
    };
  }

  // ---------- 通用 GraphQL 调用：限流退避 + 编号过期重发现 + features 自动补齐 ----------
  async function gql(op, variables, features, stop, opts = {}) {
    let qid = await getQid(op, false);
    let rediscovered = false;
    let fixes = 0;
    let errors = 0;
    const feats = { ...(features || {}) };
    for (;;) {
      if (stop.stopped) return { ok: false, stopped: true };
      if (Date.now() < rateLimitedUntil) {
        const s = Math.ceil((rateLimitedUntil - Date.now()) / 1000);
        post('progress', { reqId: opts.reqId, count: opts.count || 0, total: opts.total || 0, note: `被 X 限流，${s} 秒后自动继续…` });
        await nap(2000, stop);
        continue;
      }
      const url =
        `${location.origin}/i/api/graphql/${qid}/${op}?variables=${encodeURIComponent(JSON.stringify(variables))}` +
        `&features=${encodeURIComponent(JSON.stringify(feats))}`;
      let res;
      const ac = new AbortController();
      const t0 = Date.now();
      const watch = setInterval(() => (stop.stopped || Date.now() - t0 > 25000) && ac.abort(), 100);
      try {
        res = await origFetch(url, { credentials: 'include', headers: apiHeaders(), signal: ac.signal });
      } catch {
        res = null;
      } finally {
        clearInterval(watch);
      }
      if (stop.stopped) return { ok: false, stopped: true };
      if (!res) {
        if (++errors >= 3) return { ok: false, err: '网络请求失败' };
        await nap(1500, stop);
        continue;
      }
      if (res.status === 429) {
        markRateLimited(res.headers.get('x-rate-limit-reset'));
        return { ok: false, rateLimited: true, err: '429 限流' };
      }
      let data = null;
      try {
        data = await res.json();
      } catch {}
      if (!res.ok || !data || !data.data) {
        // 接口编号过期（X 更新了）：重新找一次
        if ((res.status === 404 || res.status === 400) && !rediscovered) {
          rediscovered = true;
          qid = await getQid(op, true);
          continue;
        }
        // 缺少参数：按 X 的提示补上再试
        const msg = (data && data.errors && data.errors[0] && data.errors[0].message) || '';
        const miss = msg.match(/cannot be null:\s*(.+)$/);
        if (miss && fixes < 4) {
          fixes++;
          miss[1].split(',').forEach((k) => k.trim() && (feats[k.trim()] = true));
          continue;
        }
        return { ok: false, status: res.status, err: 'HTTP ' + res.status + (msg ? ' ' + msg.slice(0, 80) : '') };
      }
      return { ok: true, data };
    }
  }

  // ---------- 快速模式：分页读取 关注 / 粉丝 列表 ----------
  async function scanList({ kind, userId, reqId, expectTotal }) {
    const stop = newStop();
    window.__xfmcStopScan = stop;
    const map = new Map();
    const op = kind === 'followers' ? 'Followers' : 'Following';
    let features = {};
    if (listTpl) {
      try {
        features = JSON.parse(new URL(listTpl, location.origin).searchParams.get('features') || '{}');
      } catch {}
    }
    let cursor = null;
    let endReached = false;
    for (;;) {
      if (stop.stopped) break;
      const variables = { userId: String(userId), count: 100, includePromotedContent: false };
      if (cursor) variables.cursor = cursor;
      const r = await gql(op, variables, features, stop, { reqId, count: map.size, total: expectTotal });
      if (r.stopped) break;
      if (!r.ok) {
        if (r.rateLimited) continue; // gql 内部已退避，这里继续循环
        post('scanDone', { reqId, error: r.err, needScroll: true, users: [...map.values()], aborted: stop.stopped });
        stopFlags.delete(stop);
        return;
      }
      const { raw, added } = addUsers(map, String(userId), r.data);
      post('progress', { reqId, count: map.size, total: expectTotal, note: '读取中…' });
      const next = bottomCursor(r.data);
      if (!raw || !next || next === cursor || !added) {
        endReached = true;
        break;
      }
      cursor = next;
    }
    post('scanDone', { reqId, users: [...map.values()], mode: 'fast', endReached, aborted: stop.stopped });
    stopFlags.delete(stop);
  }

  // ---------- 兜底模式：在关注/粉丝页自动滚动 ----------
  async function scrollScan({ kind, userId, reqId, expectTotal }) {
    const stop = newStop();
    window.__xfmcStopScan = stop;
    const map = lists.get(String(userId)) || new Map();
    lists.set(String(userId), map);
    lastPageEmpty[String(userId)] = false;
    let last = -1;
    let idle = 0;
    while (!stop.stopped) {
      if (Date.now() < rateLimitedUntil) {
        post('progress', { reqId, count: map.size, total: expectTotal, note: '被 X 限流，稍后自动继续…' });
        await nap(2000, stop);
        idle = 0;
        continue;
      }
      if (idle > 0 && idle % 3 === 0) {
        window.scrollBy(0, -1200);
        await nap(300, stop);
      }
      const seq = respSeq;
      const se = document.scrollingElement || document.documentElement;
      window.scrollTo(0, se.scrollHeight);
      const end = Date.now() + 2500;
      while (!stop.stopped && respSeq === seq && Date.now() < end) await sleep(100);
      await nap(200, stop);
      const n = map.size;
      post('progress', { reqId, count: n, total: expectTotal, note: '滚动读取中…' });
      if (n !== last) {
        last = n;
        idle = 0;
      } else idle++;
      if (lastPageEmpty[String(userId)] && idle >= 2) break;
      if (idle >= 5) break;
    }
    post('scanDone', { reqId, users: [...map.values()], mode: 'scroll', endReached: !!lastPageEmpty[String(userId)], aborted: stop.stopped });
    stopFlags.delete(stop);
  }

  // ---------- 搜索时间线（获客采集：关键词 + filter:blue_verified） ----------
  async function searchTimeline({ rawQuery, reqId, maxPages = 3 }) {
    const stop = newStop();
    const features = {};
    const users = new Map(); // uid -> {user, via}
    const mentions = new Map();
    let cursor = null;
    let pages = 0;
    while (!stop.stopped && pages < maxPages) {
      const variables = { rawQuery, count: 40, product: 'Latest', includePromotedContent: false };
      if (cursor) variables.cursor = cursor;
      const r = await gql('SearchTimeline', variables, features, stop, { reqId });
      if (r.stopped) break;
      if (!r.ok) {
        if (r.rateLimited) continue;
        post('searchDone', { reqId, error: r.err, users: [...users.values()], mentions: [...mentions.values()], pages });
        stopFlags.delete(stop);
        return;
      }
      pages++;
      const raw = [];
      collectUsers(r.data, raw);
      for (const x of raw) {
        const u = norm(x);
        if (u && !users.has(u.id)) users.set(u.id, { user: u, via: 'post' });
      }
      const mm = [];
      collectMentions(r.data, mm);
      for (const m of mm) {
        const id = String(m.id_str);
        if (!mentions.has(id))
          mentions.set(id, {
            id,
            screen_name: m.screen_name || '',
            name: m.name || '',
            blue: undefined, // 提及里拿不到蓝V标记，关注前会再查
            followers: null,
            followedBy: null,
          });
      }
      const next = bottomCursor(r.data);
      if (!raw.length || !next || next === cursor) break;
      cursor = next;
      await nap(800 + Math.random() * 700, stop);
    }
    post('searchDone', { reqId, users: [...users.values()], mentions: [...mentions.values()], pages, endReached: pages >= maxPages });
    stopFlags.delete(stop);
  }

  // ---------- v1.1 接口：关注 / 取关 / 关系 / 资料 ----------
  function errOf(body, res) {
    const m = body && body.errors && body.errors[0];
    return {
      code: m && m.code,
      message: (m && m.message) || (res && 'HTTP ' + res.status) || '未知错误',
    };
  }

  // 关注 / 取关。action: 'create' | 'destroy'
  async function friendship(action, id) {
    const ct0 = getCookie('ct0');
    if (!ct0) return { ok: false, error: '未登录（缺少 ct0）' };
    try {
      const res = await origFetch(location.origin + '/i/api/1.1/friendships/' + action + '.json', {
        method: 'POST',
        credentials: 'include',
        headers: { ...apiHeaders(), 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ user_id: String(id) }).toString(),
      });
      let body = null;
      try {
        body = await res.json();
      } catch {}
      if (res.status === 429) {
        markRateLimited(res.headers.get('x-rate-limit-reset'));
        return { ok: false, rateLimited: true, error: '429 限流' };
      }
      if (res.ok && body && (body.id_str === String(id) || body.screen_name)) return { ok: true };
      const e = errOf(body, res);
      // 226 = 被 X 限制关注行为；326/354 = 操作过于频繁
      const hard = res.status === 403 || e.code === 226 || e.code === 326 || e.code === 354 ||
        /unable to (follow|block)|rate limit|too many/i.test(e.message || '');
      return { ok: false, status: res.status, code: e.code, hard, error: e.message };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // 关系核查：{ iFollowThem, theyFollowMe }
  async function checkRelationship(id) {
    try {
      const res = await origFetch(location.origin + '/i/api/1.1/friendships/show.json?target_id=' + encodeURIComponent(id), {
        credentials: 'include',
        headers: apiHeaders(),
      });
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      const j = await res.json();
      const s = j.source || {};
      const t = j.target || {};
      return {
        ok: true,
        iFollowThem: !!(s.following || t.followed_by),
        theyFollowMe: !!(s.followed_by || t.following),
      };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // 悬停卡片：资料
  async function userProfile(screenName) {
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const qid = await getQid('UserByScreenName', attempt > 0);
        if (!qid) return { ok: false, error: '找不到资料接口' };
        const url =
          location.origin + '/i/api/graphql/' + qid + '/UserByScreenName?variables=' +
          encodeURIComponent(JSON.stringify({ screen_name: screenName })) + '&features=%7B%7D';
        const res = await origFetch(url, { credentials: 'include', headers: apiHeaders() });
        if (res.status === 400 || res.status === 404) continue; // 接口编号过期，重新找一次
        if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
        const j = await res.json();
        const u = norm(j && j.data && j.data.user && j.data.user.result);
        return u ? { ok: true, user: u } : { ok: false, error: '没有资料' };
      }
      return { ok: false, error: '资料接口不可用' };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // 悬停卡片：你关注的人里有谁关注了他
  async function knownFollowers(id) {
    try {
      const qs = new URLSearchParams({ include_ext_is_blue_verified: 1, skip_status: 1, cursor: -1, user_id: String(id), count: 3, with_total_count: true });
      const res = await origFetch(location.origin + '/i/api/1.1/friends/following/list.json?' + qs, {
        credentials: 'include',
        headers: apiHeaders(),
      });
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      const j = await res.json();
      return {
        ok: true,
        total: typeof j.total_count === 'number' ? j.total_count : (j.users || []).length,
        users: (j.users || []).slice(0, 3).map((u) => ({ name: u.name, screen_name: u.screen_name, avatar: u.profile_image_url_https })),
      };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // 当前登录用户（兜底：twid cookie 拿不到时用）
  async function verifyCredential() {
    try {
      const res = await origFetch(location.origin + '/i/api/1.1/account/verify_credentials.json?skip_status=true&include_email=false', {
        credentials: 'include',
        headers: apiHeaders(),
      });
      if (!res.ok) return { ok: false, error: 'HTTP ' + res.status };
      const j = await res.json();
      return { ok: true, id: String(j.id_str || j.id), screen_name: j.screen_name };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  }

  // ---------- 消息路由 ----------
  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== SRC_IN) return;
    const d = e.data;
    switch (d.type) {
      case 'scanList':
        scanList({ ...d, userId: String(d.userId) });
        break;
      case 'scrollScan':
        scrollScan({ ...d, userId: String(d.userId) });
        break;
      case 'stopScan':
        if (window.__xfmcStopScan) window.__xfmcStopScan.stopped = true;
        break;
      case 'searchTimeline':
        searchTimeline(d);
        break;
      case 'stopSearch':
        for (const s of stopFlags) s.stopped = true;
        break;
      case 'friendship':
        friendship(d.action, String(d.id)).then((r) => post('friendshipResult', { reqId: d.reqId, ...r }));
        break;
      case 'checkRelationship':
        checkRelationship(String(d.id)).then((r) => post('checkRelationshipResult', { reqId: d.reqId, ...r }));
        break;
      case 'userProfile':
        userProfile(String(d.screenName)).then((r) => post('userProfileResult', { reqId: d.reqId, ...r }));
        break;
      case 'knownFollowers':
        knownFollowers(String(d.id)).then((r) => post('knownFollowersResult', { reqId: d.reqId, ...r }));
        break;
      case 'verifyCredential':
        verifyCredential().then((r) => post('verifyCredentialResult', { reqId: d.reqId, ...r }));
        break;
      case 'ping':
        post('pong', { reqId: d.reqId });
        break;
    }
  });

  post('ready', { v: 1 });
})();