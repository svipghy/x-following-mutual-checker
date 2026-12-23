// content-engines.js — 引擎层：风控保护 / 扫描 / 基线对比 / 采集获客 / 自动关注 / 批量取关 / 回关检查
(() => {
  const XF = window.__XF;
  if (!XF) return;

  // ================= 任务桥（扫描/搜索这类长任务，走 scanDone/searchDone 事件） =================
  const taskPending = new Map();
  let taskSeq = 0;
  function taskCall(type, data) {
    return new Promise((resolve) => {
      const reqId = 'task_' + ++taskSeq;
      taskPending.set(reqId, resolve);
      window.postMessage({ source: 'xfmc-c', type, reqId, ...data }, location.origin);
    });
  }

  XF.task = { phase: null, count: 0, total: 0, t0: 0, note: '' };
  XF.engines = {};

  XF.onPageEvent = (d) => {
    if (d.type === 'progress') {
      XF.task = { ...XF.task, count: d.count || XF.task.count, total: d.total || XF.task.total, note: d.note || '' };
      XF.onProgress && XF.onProgress();
      return;
    }
    if ((d.type === 'scanDone' || d.type === 'searchDone') && taskPending.has(d.reqId)) {
      taskPending.get(d.reqId)(d);
      taskPending.delete(d.reqId);
    }
  };

  // ================= 风控引擎 =================
  // 设计依据（X 的 aggressive following / follow churn 规则 + 两个参考项目的实测参数）：
  //  1. 随机化间隔：固定间隔是机器人特征，每次操作在 [min,max] 内随机再乘 0.85~1.25 偏斜
  //  2. 会话上限 + 强制随机休息：模拟真人「刷一会儿歇一会儿」
  //  3. 每日配额：关注/取关分开计数，达到上限自动停，跨天重置
  //  4. 连续失败熔断：3 次失败休眠 15 分钟；遇 226/429 等硬限制休眠 60 分钟
  //  5. 活跃时段：只在设定小时里执行自动操作，避免凌晨机械行为
  //  6. 微长休：每次操作后小概率追加 2~5 分钟随机休息，打破节奏规律
  //  7. 新号预热：工具启用前 3 天关注上限压到 20/天
  //  8. 小账号降额：关注数 < 200 的账号上限打 5 折
  //  9. churn 防护：工具关注的对象，观察期内（默认 3 天）不允许取关，避免 follow→unfollow 被风控识别
  // 10. 走页面自己的会话（bearer + ct0），流量特征与正常网页操作一致，无第三方服务器
  const RISK = {
    stopRequested: false,
    consecutiveFails: 0,
    hardBlockUntil: 0,
    breakUntil: 0,
    sessionFollows: 0,
    sessionUnfollows: 0,
    breakTriggered: false,

    begin() {
      this.stopRequested = false;
      this.breakTriggered = false;
    },
    stop() {
      this.stopRequested = true;
    },
    activeHourOk() {
      const set = XF.getSettings();
      const hh = new Date().getHours();
      const s = set.activeHoursStart, e = set.activeHoursEnd;
      if (s <= e) return hh >= s && hh < e;
      return hh >= s || hh < e;
    },
    nextWindowStart() {
      const set = XF.getSettings();
      const d = new Date();
      const cand = new Date(d);
      cand.setHours(set.activeHoursStart, 0, 0, 0);
      if (cand <= d) cand.setDate(cand.getDate() + 1);
      return cand.getTime();
    },
    checkGates(kind) {
      const set = XF.getSettings();
      if (this.stopRequested) return { ok: false, reason: '已停止' };
      if (Date.now() < this.hardBlockUntil)
        return { ok: false, waitUntil: this.hardBlockUntil, reason: '触发 X 硬限制保护，休眠中' };
      if (!this.activeHourOk())
        return { ok: false, waitUntil: this.nextWindowStart(), reason: '不在活跃时段，等待中' };
      if (Date.now() < this.breakUntil)
        return { ok: false, waitUntil: this.breakUntil, reason: '会话休息中' };
      const q = XF.quotaFor(kind);
      if (q.left <= 0) return { ok: false, reason: '今日' + (kind === 'follow' ? '关注' : '取关') + '配额已用完（' + q.used + '/' + q.cap + '）' };
      const sessionMax = kind === 'follow' ? set.followSessionMax : set.unfollowSessionMax;
      const used = kind === 'follow' ? this.sessionFollows : this.sessionUnfollows;
      if (used >= sessionMax) {
        const bMin = kind === 'follow' ? set.followBreakMin : set.unfollowBreakMin;
        const bMax = kind === 'follow' ? set.followBreakMax : set.unfollowBreakMax;
        this.breakUntil = Date.now() + XF.rnd(bMin, bMax) * 60e3;
        if (kind === 'follow') this.sessionFollows = 0;
        else this.sessionUnfollows = 0;
        XF.log('warn', `已达单次会话上限 ${sessionMax} 个，强制休息 ${Math.round((this.breakUntil - Date.now()) / 60e3)} 分钟`);
        return { ok: false, waitUntil: this.breakUntil, reason: '会话休息中' };
      }
      return { ok: true };
    },
    onResult(kind, r) {
      if (r && r.ok) {
        this.consecutiveFails = 0;
        return;
      }
      if (r && (r.hard || r.rateLimited)) {
        this.hardBlockUntil = Date.now() + XF.getSettings().hardBlockSleepMin * 60e3;
        this.consecutiveFails = 0;
        this.breakTriggered = true;
        XF.log('err', `触发 X 硬限制（${r.error || '429/226'}），自动休眠 ${XF.getSettings().hardBlockSleepMin} 分钟后再试`);
      } else {
        this.consecutiveFails++;
        if (this.consecutiveFails >= 3) {
          this.breakUntil = Date.now() + XF.getSettings().consecutiveFailSleepMin * 60e3;
          this.consecutiveFails = 0;
          this.breakTriggered = true;
          XF.log('err', `连续失败 3 次，休眠 ${XF.getSettings().consecutiveFailSleepMin} 分钟（可能被限流，请稍后再试）`);
        }
      }
    },
    async wait(kind) {
      const set = XF.getSettings();
      let ms =
        kind === 'follow'
          ? XF.rnd(set.followDelayMin, set.followDelayMax)
          : XF.rnd(set.unfollowDelayMin, set.unfollowDelayMax);
      ms = Math.round(ms * XF.rnd(0.85, 1.25)); // 随机偏斜，避免固定间隔特征
      if (Math.random() < set.microBreakChance) {
        const extra = XF.rnd(set.microBreakMin, set.microBreakMax);
        XF.log('info', `随机长休 ${Math.round(extra / 1000)} 秒（打破机械节奏）`);
        ms += extra;
      }
      const end = Date.now() + ms;
      while (!this.stopRequested && Date.now() < end) await XF.sleep(Math.min(250, end - Date.now()));
    },
    status() {
      return {
        breakUntil: this.breakUntil,
        hardBlockUntil: this.hardBlockUntil,
        sessionFollows: this.sessionFollows,
        sessionUnfollows: this.sessionUnfollows,
        consecutiveFails: this.consecutiveFails,
        quotaFollow: XF.quotaFor('follow'),
        quotaUnfollow: XF.quotaFor('unfollow'),
        stopRequested: this.stopRequested,
      };
    },
  };
  XF.RISK = RISK;

  // churn 防护：工具关注过的对象，观察期内不许取关
  XF.canUnfollow = function (uid) {
    const st = XF.getState();
    const set = XF.getSettings();
    const log = st.followLog[uid];
    if (log && log.status === 'followed') {
      const age = Date.now() - log.at;
      if (age < 24 * 3600e3) return { ok: false, reason: '24 小时内关注过（防 churn 保护）' };
      if (age < set.followBackCheckDays * 86400e3)
        return { ok: false, reason: `未满 ${set.followBackCheckDays} 天回关观察期` };
    }
    return { ok: true };
  };

  // ================= 扫描：关注列表 =================
  const ENG = XF.engines;
  ENG.scanBusy = null;

  function readListCountFromDom(kind) {
    const handle = XF.getMyHandle();
    if (!handle) return 0;
    const a = document.querySelector(`a[href="/${handle}/${kind}" i]`);
    const m = a && a.textContent.replace(/[,\s]/g, '').match(/^(\d+)/);
    return m ? Number(m[1]) : 0;
  }

  ENG.scanFollowing = async function () {
    if (ENG.scanBusy) return XF.log('warn', '已有扫描任务在运行');
    const st = XF.getState();
    ENG.scanBusy = 'following';
    XF.task = { phase: 'following', count: 0, total: readListCountFromDom('following') || st.lastFollowingCount || 0, t0: Date.now(), note: '正在读取关注列表…' };
    XF.onProgress && XF.onProgress();
    const r = await taskCall('scanList', { kind: 'following', userId: XF.getViewerId(), expectTotal: st.lastFollowingCount || 0 });
    ENG.scanBusy = null;
    if (r.error && !r.users?.length) {
      // 快速模式失败：在关注页则改滚动模式，否则提示跳转
      const handle = XF.getMyHandle();
      const onListPage = handle && location.pathname.toLowerCase() === `/${handle}/following`.toLowerCase();
      if (r.needScroll && onListPage) {
        XF.task.note = '快速模式不可用，改用滚动读取…';
        const r2 = await taskCall('scrollScan', { kind: 'following', userId: XF.getViewerId(), expectTotal: XF.task.total });
        return finishScan(r2, 'following');
      }
      XF.log('err', '扫描失败：' + (r.error || '未知原因') + (r.needScroll ? '（可到关注页重试，会自动改用滚动模式）' : ''));
      XF.onScanDone && XF.onScanDone('following', { error: r.error });
      return;
    }
    finishScan(r, 'following');
  };

  ENG.scanFollowers = async function () {
    if (ENG.scanBusy) return XF.log('warn', '已有扫描任务在运行');
    const st = XF.getState();
    ENG.scanBusy = 'followers';
    XF.task = { phase: 'followers', count: 0, total: readListCountFromDom('followers') || st.lastFollowersCount || 0, t0: Date.now(), note: '正在读取粉丝列表…' };
    XF.onProgress && XF.onProgress();
    const r = await taskCall('scanList', { kind: 'followers', userId: XF.getViewerId(), expectTotal: st.lastFollowersCount || 0 });
    ENG.scanBusy = null;
    if (r.error && !r.users?.length) {
      const handle = XF.getMyHandle();
      const onListPage = handle && location.pathname.toLowerCase() === `/${handle}/followers`.toLowerCase();
      if (r.needScroll && onListPage) {
        XF.task.note = '快速模式不可用，改用滚动读取…';
        const r2 = await taskCall('scrollScan', { kind: 'followers', userId: XF.getViewerId(), expectTotal: XF.task.total });
        return finishScan(r2, 'followers');
      }
      XF.log('err', '粉丝扫描失败：' + (r.error || '未知原因'));
      XF.onScanDone && XF.onScanDone('followers', { error: r.error });
      return;
    }
    finishScan(r, 'followers');
  };

  ENG.stopScan = function () {
    window.postMessage({ source: 'xfmc-c', type: 'stopScan' }, location.origin);
    XF.log('info', '正在停止扫描，马上保存已读取的部分…');
  };

  function finishScan(r, kind) {
    const users = r.users || [];
    if (!users.length) {
      XF.log('err', r.aborted ? '已停止，还没读到数据' : '没读到数据，刷新页面后再试');
      XF.onScanDone && XF.onScanDone(kind, { error: 'no data' });
      return;
    }
    // 数据格式保护：X 改了接口时不误判
    if (users.length >= 20 && users.every((u) => u.followedBy !== true)) {
      XF.log('err', '读到的数据里看不出关注关系，X 可能改了接口，本次结果未保存（请反馈）');
      XF.onScanDone && XF.onScanDone(kind, { error: 'format' });
      return;
    }
    const res = kind === 'following' ? applyFollowingScan(users, r.endReached, r.aborted) : applyFollowersScan(users, r.endReached, r.aborted);
    XF.onScanDone && XF.onScanDone(kind, res);
  }

  async function applyFollowingScan(users, endReached, partial) {
    const st = XF.getState();
    const now = Date.now();
    const cur = new Map(users.map((u) => [u.id, u]));
    const added = [];

    // 曾经互关、现在仍在关注里、但对方不再关注我 => 取关了我
    for (const id of Object.keys(st.mutualBaseline || {})) {
      const u = cur.get(id);
      if (u && u.followedBy === false && !st.unfollowedMe[id]) {
        st.unfollowedMe[id] = { ...u, detectedAt: now };
        added.push(id);
      }
    }
    for (const id of Object.keys(st.unfollowedMe)) {
      const u = cur.get(id);
      if (u) {
        if (u.followedBy) delete st.unfollowedMe[id]; // 又关注回来了
        else st.unfollowedMe[id] = { ...st.unfollowedMe[id], ...u, detectedAt: st.unfollowedMe[id].detectedAt };
      } else if (endReached) delete st.unfollowedMe[id]; // 我已经不关注他了
    }
    // 关注表更新：完整扫描整体替换（清掉已在站外取关的人）；部分扫描只合并，
    // 保留没读到的部分，否则回关候选会把「其实关注了但这次没读到」的人误列进来
    if (partial) {
      for (const u of users) st.following[u.id] = u;
    } else {
      const nextFollowing = {};
      for (const u of users) nextFollowing[u.id] = u;
      st.following = nextFollowing;
    }
    // 基线：只有完整扫描才更新，避免半截数据污染
    if (!partial && endReached) {
      const base = {};
      for (const u of users) if (u.followedBy) base[u.id] = 1;
      st.mutualBaseline = base;
      st.scanIncomplete = false;
    } else {
      st.scanIncomplete = true;
    }
    if (added.length) {
      st.history = st.history || [];
      st.history.push({ date: XF.today(), ids: added });
      st.history = st.history.slice(-60);
    }
    st.lastScanAt = now;
    if (!partial) st.lastFollowingCount = users.length;
    // 候选池状态同步：已关注的标记出来
    for (const c of Object.values(st.candidates || {})) {
      if (st.following[c.id] && c.status === 'new') c.status = 'followed';
    }
    await XF.saveState();
    const mutualN = users.filter((u) => u.followedBy === true).length;
    XF.log('ok', `关注扫描完成：${users.length} 人（互关 ${mutualN}，未回关 ${users.length - mutualN}）${added.length ? `，新发现 ${added.length} 个取关你的账号` : ''}${partial ? '【部分】' : ''}`);
    return { added: added.length, total: users.length, mutual: mutualN };
  }

  async function applyFollowersScan(users, endReached, partial) {
    const st = XF.getState();
    const now = Date.now();
    if (!partial && endReached) {
      const next = {};
      for (const u of users) next[u.id] = u;
      st.followers = next;
      st.lastFollowersCount = users.length;
      st.lastFollowersScanAt = now;
    } else {
      // 部分扫描：合并
      for (const u of users) st.followers[u.id] = { ...(st.followers[u.id] || {}), ...u };
    }
    await XF.saveState();
    const st2 = XF.getState();
    const nfb = Object.values(st2.followers).filter((u) => !st2.following[u.id]).length;
    XF.log('ok', `粉丝扫描完成：${users.length} 人，其中 ${nfb} 人你没回关（回关候选）${partial ? '【部分】' : ''}`);
    return { total: users.length, followBackCandidates: nfb };
  }

  // ================= 候选池（获客） =================
  function addCandidate(u, source, extra = {}) {
    const st = XF.getState();
    st.candidates = st.candidates || {};
    const id = u.id || u.id_str;
    if (!id || id === String(XF.getViewerId())) return false;
    if (st.ignored[id]) return false;
    const old = st.candidates[id];
    if (old) {
      // 重复出现 = 活跃，前置并记录多来源
      old.queuedAt = Date.now();
      if (source && !old.source.includes(source)) old.source = old.source + ' + ' + source;
      return false;
    }
    st.candidates[id] = {
      id,
      screen_name: u.screen_name || u.screenName || '',
      name: u.name || '',
      avatar: u.avatar || u.profile_image_url_https || '',
      blue: u.blue === undefined ? extra.blue : !!u.blue,
      followers: u.followers != null ? u.followers : extra.followers ?? null,
      source,
      queuedAt: Date.now(),
      status: 'new', // new | following | followed | follows_you | unavailable | skipped
      note: '',
    };
    return true;
  }
  XF.addCandidate = addCandidate;

  ENG.candidatesSorted = function () {
    const st = XF.getState();
    const set = XF.getSettings();
    return Object.values(st.candidates || {})
      .filter((c) => !set.onlyBlue || c.blue !== false)
      .sort((a, b) => (b.followers || 0) - (a.followers || 0) || b.queuedAt - a.queuedAt);
  };

  function candidateCounts() {
    const st = XF.getState();
    const all = Object.values(st.candidates || {});
    return {
      total: all.length,
      new: all.filter((c) => c.status === 'new').length,
      followed: all.filter((c) => c.status === 'followed').length,
      followsYou: all.filter((c) => c.status === 'follows_you').length,
      unavailable: all.filter((c) => c.status === 'unavailable').length,
    };
  }
  ENG.candidateCounts = candidateCounts;

  // ================= 采集引擎（关键词搜索轮换 + @提及 + 互关对象蓝V粉丝） =================
  const COL = (ENG.collection = {
    running: false,
    kwIndex: 0,
    nextRotateAt: 0,
    vfRound: 0,
    stats: { posts: 0, added: 0, rounds: 0 },
  });

  ENG.startCollection = async function () {
    if (COL.running) return;
    const st = XF.getState();
    if (!st.keywords.length) return XF.log('warn', '还没有关键词，去「获客」页添加');
    COL.running = true;
    RISK.begin();
    COL.stats = { posts: 0, added: 0, rounds: 0 };
    XF.log('ok', '采集已启动：关键词搜索 + @提及' + (XF.getSettings().collectVerifiedFollowers ? ' + 互关对象蓝V粉丝' : ''));
    XF.onCollectChange && XF.onCollectChange();

    while (COL.running && !RISK.stopRequested) {
      const set = XF.getSettings();
      const kws = st.keywords;
      const kw = kws[COL.kwIndex % kws.length];
      COL.stats.rounds++;
      const rawQuery = `${kw} filter:blue_verified`;
      XF.task = { phase: 'collect', count: 0, total: 0, t0: Date.now(), note: `搜索「${kw}」…` };
      XF.onProgress && XF.onProgress();
      const r = await taskCall('searchTimeline', { rawQuery, maxPages: 2 });
      if (r.error) {
        XF.log('err', `搜索「${kw}」失败：${r.error}`);
      } else {
        COL.stats.posts += (r.users || []).length;
        let added = 0;
        for (const { user } of r.users || []) if (addCandidate(user, '搜索:' + kw)) added++;
        if (set.collectMentions) for (const m of r.mentions || []) if (addCandidate(m, '@提及:' + kw, { blue: undefined })) added++;
        COL.stats.added += added;
        XF.log('ok', `搜索「${kw}」：${(r.users || []).length} 个发帖人 + ${(r.mentions || []).length} 个 @ 提及，新增候选 ${added}`);
      }
      // 互关对象的蓝V粉丝采集（每轮采集后偶尔做一次）
      if (set.collectVerifiedFollowers && COL.vfRound % 3 === 2) await collectVerifiedFollowers();
      COL.vfRound++;

      // 关键词轮换
      if (Date.now() >= COL.nextRotateAt) {
        COL.kwIndex++;
        COL.nextRotateAt = Date.now() + XF.rnd(set.searchRotateMin, set.searchRotateMax) * 1000;
        XF.log('info', `切换关键词 → 「${st.keywords[COL.kwIndex % st.keywords.length]}」`);
      }
      // 页面停留间隔
      await sleepUntilStop(set.scanIntervalSec * 1000);
    }
    COL.running = false;
    XF.log('info', '采集已停止');
    XF.onCollectChange && XF.onCollectChange();
  };

  ENG.stopCollection = function () {
    COL.running = false;
    XF.onCollectChange && XF.onCollectChange();
  };

  function sleepUntilStop(ms) {
    return new Promise((resolve) => {
      const end = Date.now() + ms;
      const t = setInterval(() => {
        if (!COL.running || RISK.stopRequested || Date.now() >= end) {
          clearInterval(t);
          resolve();
        }
      }, 200);
    });
  }

  // 从互关对象的粉丝页采集蓝V（xfollowing 的 verified_followers 思路）
  async function collectVerifiedFollowers() {
    const st = XF.getState();
    const set = XF.getSettings();
    const mutuals = Object.values(st.following || {}).filter((u) => u.followedBy === true);
    if (!mutuals.length) return;
    // 随机挑几个互关对象（粉丝基数大的优先但加随机，避免总盯同几个）
    const picks = mutuals
      .slice()
      .sort((a, b) => (b.followers || 0) - (a.followers || 0))
      .slice(0, Math.max(20, set.vfUsersToScan * 4))
      .sort(() => Math.random() - 0.5)
      .slice(0, set.vfUsersToScan);
    for (const m of picks) {
      if (!COL.running || RISK.stopRequested) return;
      XF.task = { phase: 'collect', count: 0, total: 0, t0: Date.now(), note: `读取 @${m.screen_name} 的粉丝…` };
      XF.onProgress && XF.onProgress();
      const r = await taskCall('scanList', { kind: 'followers', userId: m.id, expectTotal: m.followers || 0 });
      const users = r.users || [];
      let added = 0;
      for (const u of users.slice(0, 200)) {
        // 只要蓝V、且我没关注、且对方没关注我（关注我的直接进回关候选更有价值，但这里目标是涨互关，先收未关注的）
        if (!u.blue) continue;
        if (st.following[u.id]) continue;
        if (u.id === String(XF.getViewerId())) continue;
        if (addCandidate(u, '粉丝:@' + m.screen_name)) added++;
      }
      COL.stats.added += added;
      if (added) XF.log('ok', `@${m.screen_name} 的粉丝页：新增 ${added} 个蓝V候选`);
      await XF.sleep(XF.rnd(3000, 6000));
    }
  }

  // ================= 关注引擎（手动批量 + 自动） =================
  const AF = (ENG.autoFollow = { running: false });

  async function doFollowOne(c) {
    // c: candidate 对象
    const st = XF.getState();
    c.status = 'following';
    XF.onCandidatesChange && XF.onCandidatesChange();
    const rel = await XF.callPage('checkRelationship', { id: c.id });
    if (rel.ok) {
      if (rel.iFollowThem) {
        c.status = 'followed';
        c.note = '已关注过';
        XF.onCandidatesChange && XF.onCandidatesChange();
        return { ok: true, skipped: true };
      }
      if (rel.theyFollowMe && !XF.getSettings().allowFollowBack) {
        c.status = 'follows_you';
        c.note = '对方关注了你（设置不回关）';
        XF.onCandidatesChange && XF.onCandidatesChange();
        return { ok: true, skipped: true };
      }
      if (rel.theyFollowMe) c.note = '回关（对方已关注你）';
    }
    let r = await XF.callPage('friendship', { action: 'create', id: c.id });
    if (!r.ok && !r.hard && !r.rateLimited) {
      // 接口失败 → DOM 兜底（后台标签页自动点「关注」按钮）
      r = await chrome.runtime
        .sendMessage({ type: 'domAction', action: 'follow', id: c.id, screenName: c.screen_name, origin: location.origin })
        .catch((e) => ({ ok: false, error: String(e) }));
    }
    RISK.onResult('follow', r);
    if (r.ok) {
      c.status = 'followed';
      st.followLog[c.id] = { at: Date.now(), sn: c.screen_name, status: 'followed', checkedAt: 0 };
      // 乐观更新关注表：回关候选列表里立即消失，下次扫描校准
      st.following[c.id] = { ...(st.following[c.id] || {}), id: c.id, screen_name: c.screen_name, name: c.name, followedBy: !!c.note?.includes('回关'), blue: c.blue, followers: c.followers };
      XF.bumpQuota('follow');
      RISK.sessionFollows++;
      XF.log('ok', `已关注 @${c.screen_name}${c.note ? '（' + c.note + '）' : ''}（今日 ${XF.quotaFor('follow').used}/${XF.quotaFor('follow').cap}）`);
    } else if (r.hard || r.rateLimited) {
      c.note = '触发限制：' + (r.error || '');
    } else {
      c.status = 'new'; // 软失败，下次再试
      c.note = r.error || '';
    }
    XF.onCandidatesChange && XF.onCandidatesChange();
    return r;
  }

  // 手动批量关注：按列表顺序，带完整风控节奏
  ENG.runFollowQueue = async function (list) {
    if (AF.running) return XF.log('warn', '关注引擎忙');
    AF.running = true;
    RISK.begin();
    let ok = 0, skip = 0, fail = 0;
    XF.task = { phase: 'follow', count: 0, total: list.length, t0: Date.now(), note: '' };
    for (let i = 0; i < list.length; i++) {
      if (RISK.stopRequested) break;
      const gates = RISK.checkGates('follow');
      if (!gates.ok) {
        if (gates.waitUntil) {
          XF.task.note = `${gates.reason}，${Math.max(0, Math.round((gates.waitUntil - Date.now()) / 1000))} 秒后继续`;
          XF.onProgress && XF.onProgress();
          await XF.sleep(Math.min(60e3, gates.waitUntil - Date.now()));
          i--;
          continue;
        }
        XF.log('warn', gates.reason + '，批量关注暂停');
        break;
      }
      XF.task = { ...XF.task, count: i + 1, note: `关注中 ${i + 1}/${list.length}（成功 ${ok}，跳过 ${skip}，失败 ${fail}）` };
      XF.onProgress && XF.onProgress();
      const r = await doFollowOne(list[i]);
      if (r.ok && r.skipped) skip++;
      else if (r.ok) ok++;
      else fail++;
      if (RISK.breakTriggered) {
        const waitMs = Math.max(RISK.breakUntil, RISK.hardBlockUntil) - Date.now();
        if (waitMs > 0) {
          XF.task.note = `熔断休眠，${Math.round(waitMs / 60e3)} 分钟后继续`;
          XF.onProgress && XF.onProgress();
          await XF.sleep(waitMs);
          RISK.breakTriggered = false;
        }
      }
      if (i < list.length - 1 && !RISK.stopRequested) await RISK.wait('follow');
    }
    AF.running = false;
    RISK.stopRequested = false;
    XF.log('ok', `批量关注结束：成功 ${ok}，跳过 ${skip}，失败 ${fail}`);
    XF.onProgress && XF.onProgress();
    XF.onCandidatesChange && XF.onCandidatesChange();
  };

  ENG.stopFollow = function () {
    RISK.stop();
    AF.running = false;
  };

  // 自动关注：从候选池持续取，带会话/配额/时段/熔断全套保护
  ENG.startAutoFollow = async function () {
    if (AF.running) return;
    AF.running = true;
    RISK.begin();
    XF.log('ok', '自动关注已启动（受配额/会话/时段/熔断保护，随时可停）');
    XF.onAutoFollowChange && XF.onAutoFollowChange();
    while (AF.running && !RISK.stopRequested) {
      const gates = RISK.checkGates('follow');
      if (!gates.ok) {
        XF.task = { phase: 'auto', count: 0, total: 0, t0: Date.now(), note: gates.reason };
        XF.onProgress && XF.onProgress();
        if (gates.waitUntil) {
          await XF.sleep(Math.min(60e3, Math.max(1000, gates.waitUntil - Date.now())));
          continue;
        }
        // 配额用完：停到明天
        XF.log('info', gates.reason + '，自动关注暂停，明天配额重置后手动再启动');
        break;
      }
      const c = ENG.candidatesSorted().find((x) => x.status === 'new');
      if (!c) {
        XF.log('info', '候选池里没有待关注账号了，去「获客」页采集或添加关键词');
        break;
      }
      XF.task = { phase: 'auto', count: RISK.sessionFollows, total: XF.getSettings().followSessionMax, t0: Date.now(), note: `自动关注 @${c.screen_name}` };
      XF.onProgress && XF.onProgress();
      await doFollowOne(c);
      if (AF.running && !RISK.stopRequested) await RISK.wait('follow');
    }
    AF.running = false;
    XF.onAutoFollowChange && XF.onAutoFollowChange();
    XF.onProgress && XF.onProgress();
  };

  ENG.stopAutoFollow = function () {
    ENG.stopFollow();
    XF.log('info', '自动关注已停止');
    XF.onAutoFollowChange && XF.onAutoFollowChange();
  };

  // ================= 回关检查（关注 N 天后没回关 → 列入取关建议） =================
  ENG.checkFollowBacks = async function () {
    const st = XF.getState();
    const set = XF.getSettings();
    const now = Date.now();
    const due = [];
    for (const [uid, log] of Object.entries(st.followLog || {})) {
      if (log.status !== 'followed') continue;
      if (log.checkedAt && now - log.checkedAt < 7 * 86400e3) continue; // 7 天内查过的不重复查
      if (now - log.at < set.followBackCheckDays * 86400e3) continue;
      due.push(uid);
    }
    if (!due.length) return 0;
    st.unfollowSuggestions = st.unfollowSuggestions || {};
    let nfb = 0;
    const batch = due.slice(0, 50);
    for (const uid of batch) {
      const log = st.followLog[uid];
      const rel = await XF.callPage('checkRelationship', { id: uid });
      log.checkedAt = now;
      if (rel.ok && !rel.theyFollowMe) {
        nfb++;
        st.unfollowSuggestions[uid] = { sn: log.sn, at: now, days: Math.floor((now - log.at) / 86400e3) };
      } else if (rel.ok && rel.theyFollowMe) {
        delete st.unfollowSuggestions[uid]; // 回关了，移出建议
      }
      await XF.sleep(XF.rnd(1500, 3500));
    }
    await XF.saveState();
    if (nfb) XF.log('warn', `回关检查：${batch.length} 个到期账号里 ${nfb} 个仍未回关，已列入取关建议`);
    else XF.log('ok', `回关检查：${batch.length} 个到期账号都回关了`);
    XF.onSuggestionsChange && XF.onSuggestionsChange();
    return nfb;
  };

  // ================= 取关引擎 =================
  ENG.runUnfollowQueue = async function (list, opts = {}) {
    if (ENG.unfollowBusy) return XF.log('warn', '取关引擎忙');
    ENG.unfollowBusy = true;
    RISK.begin();
    let ok = 0, fail = 0, skip = 0;
    XF.task = { phase: 'unfollow', count: 0, total: list.length, t0: Date.now(), note: '' };
    for (let i = 0; i < list.length; i++) {
      if (RISK.stopRequested) break;
      const u = list[i];
      const guard = XF.canUnfollow(u.id);
      if (!guard.ok) {
        skip++;
        XF.log('warn', `跳过 @${u.screen_name}：${guard.reason}`);
        continue;
      }
      const gates = RISK.checkGates('unfollow');
      if (!gates.ok) {
        if (gates.waitUntil) {
          XF.task.note = `${gates.reason}，${Math.max(0, Math.round((gates.waitUntil - Date.now()) / 1000))} 秒后继续`;
          XF.onProgress && XF.onProgress();
          await XF.sleep(Math.min(60e3, gates.waitUntil - Date.now()));
          i--;
          continue;
        }
        XF.log('warn', gates.reason + '，批量取关暂停');
        break;
      }
      XF.task = { ...XF.task, count: i + 1, note: `取关中 ${i + 1}/${list.length}（成功 ${ok}，失败 ${fail}，跳过 ${skip}）` };
      XF.onProgress && XF.onProgress();
      let r = await XF.callPage('friendship', { action: 'destroy', id: u.id });
      if (!r.ok && !r.hard && !r.rateLimited) {
        // 接口失败 → DOM 兜底（后台标签页自动点按钮）
        XF.task.note = `@${u.screen_name} 接口失败，改用页面方式…`;
        XF.onProgress && XF.onProgress();
        r = await chrome.runtime
          .sendMessage({ type: 'domAction', action: 'unfollow', id: u.id, screenName: u.screen_name, origin: location.origin })
          .catch((e) => ({ ok: false, error: String(e) }));
      }
      RISK.onResult('unfollow', r);
      if (r.ok) {
        ok++;
        XF.bumpQuota('unfollow');
        RISK.sessionUnfollows++;
        const st = XF.getState();
        st.unfollowLog = st.unfollowLog || [];
        st.unfollowLog.push({ uid: u.id, sn: u.screen_name, at: Date.now() });
        delete st.unfollowedMe[u.id];
        delete st.following[u.id];
        delete st.mutualBaseline[u.id];
        delete (st.unfollowSuggestions || {})[u.id];
        XF.log('ok', `已取关 @${u.screen_name}（今日 ${XF.quotaFor('unfollow').used}/${XF.quotaFor('unfollow').cap}）`);
      } else {
        fail++;
        XF.log('err', `取关 @${u.screen_name} 失败：${r.error || '未知'}`);
      }
      XF.onUnfollowDone && XF.onUnfollowDone(u, r);
      if (RISK.breakTriggered) {
        const waitMs = Math.max(RISK.breakUntil, RISK.hardBlockUntil) - Date.now();
        if (waitMs > 0) {
          XF.task.note = `熔断休眠，${Math.round(waitMs / 60e3)} 分钟后继续`;
          XF.onProgress && XF.onProgress();
          await XF.sleep(waitMs);
          RISK.breakTriggered = false;
        }
      }
      if (i < list.length - 1 && !RISK.stopRequested) await RISK.wait('unfollow');
    }
    ENG.unfollowBusy = false;
    RISK.stopRequested = false;
    XF.log('ok', `批量取关结束：成功 ${ok}，失败 ${fail}，跳过 ${skip}${RISK.stopRequested ? '（手动停止）' : ''}`);
    await XF.saveState();
    XF.onProgress && XF.onProgress();
    XF.onUnfollowQueueDone && XF.onUnfollowQueueDone({ ok, fail, skip });
  };

  ENG.stopUnfollow = function () {
    RISK.stop();
  };

  // 单个取关（UI 用）
  ENG.unfollowSingle = async function (u) {
    const guard = XF.canUnfollow(u.id);
    if (!guard.ok) {
      XF.log('warn', `@${u.screen_name}：${guard.reason}`);
      return { ok: false, error: guard.reason };
    }
    const gates = RISK.checkGates('unfollow');
    if (!gates.ok && !gates.waitUntil) {
      XF.log('warn', gates.reason);
      return { ok: false, error: gates.reason };
    }
    let r = await XF.callPage('friendship', { action: 'destroy', id: u.id });
    if (!r.ok && !r.hard && !r.rateLimited) {
      r = await chrome.runtime
        .sendMessage({ type: 'domAction', action: 'unfollow', id: u.id, screenName: u.screen_name, origin: location.origin })
        .catch((e) => ({ ok: false, error: String(e) }));
    }
    if (r.ok) {
      const st = XF.getState();
      XF.bumpQuota('unfollow');
      st.unfollowLog = st.unfollowLog || [];
      st.unfollowLog.push({ uid: u.id, sn: u.screen_name, at: Date.now() });
      delete st.unfollowedMe[u.id];
      delete st.following[u.id];
      delete st.mutualBaseline[u.id];
      await XF.saveState();
      XF.log('ok', `已取关 @${u.screen_name}`);
    }
    return r;
  };

  // 单个回关（粉丝页用）
  ENG.followBackSingle = async function (u) {
    const st = XF.getState();
    const gates = RISK.checkGates('follow');
    if (!gates.ok && !gates.waitUntil) return { ok: false, error: gates.reason };
    const r = await XF.callPage('friendship', { action: 'create', id: u.id });
    RISK.onResult('follow', r);
    if (r.ok) {
      st.followLog[u.id] = { at: Date.now(), sn: u.screen_name, status: 'followed', checkedAt: 0 };
      st.following[u.id] = { ...(st.following[u.id] || {}), id: u.id, screen_name: u.screen_name, name: u.name, followedBy: true, blue: u.blue, followers: u.followers };
      delete st.unfollowSuggestions?.[u.id];
      XF.bumpQuota('follow');
      await XF.saveState();
      XF.log('ok', `已回关 @${u.screen_name}`);
    }
    return r;
  };
})();