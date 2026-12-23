// content-core.js — 隔离环境基础层：存储 / 通信 / 主题 / 日志 / 工具函数
// 与 content-engines.js、content-ui.js 共享 window.__XF 命名空间（manifest 里按顺序加载）。
(() => {
  if (window.top !== window) return;
  if (window.__XF) return;

  const XF = (window.__XF = {});

  const SRC_IN = 'xfmc-c'; // isolated -> page
  const SRC_OUT = 'xfmc-p'; // page -> isolated

  // ================= 工具 =================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const rnd = (a, b) => a + Math.random() * (b - a);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  };
  const fmtNum = (n) => (n == null ? '—' : n >= 1e4 ? (n / 1e4).toFixed(1) + '万' : String(n));
  const fmtFull = (n) => (typeof n === 'number' ? n.toLocaleString('en-US') : '—');
  const fmtDate = (t) => {
    if (!t) return '';
    const d = new Date(t);
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const fmtDur = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    if (s < 60) return s + '秒';
    if (s < 3600) return `${Math.floor(s / 60)}分${String(s % 60).padStart(2, '0')}秒`;
    return `${Math.floor(s / 3600)}小时${Math.floor((s % 3600) / 60)}分`;
  };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k === 'dataset') for (const [dk, dv] of Object.entries(v)) el.dataset[dk] = dv;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const c of kids.flat(Infinity)) {
      if (c == null || c === false) continue;
      el.append(c.nodeType ? c : document.createTextNode(String(c)));
    }
    return el;
  }

  Object.assign(XF, { sleep, rnd, clamp, today, fmtNum, fmtFull, fmtDate, fmtDur, h });

  // ================= 设置默认值（风控参数都在这一处） =================
  const DEFAULTS = {
    // ---- 批量取关 ----
    unfollowDelayMin: 4000, // 每个之间的随机间隔下限（毫秒），别调太小
    unfollowDelayMax: 9000,
    unfollowDailyCap: 80, // 每天取关上限，达到自动停
    unfollowSessionMax: 40, // 单次会话上限，达到强制休息
    unfollowBreakMin: 15, // 会话休息时长（分钟，随机范围）
    unfollowBreakMax: 40,
    // ---- 关注（涨粉） ----
    followDelayMin: 60000, // 自动关注间隔 60~150 秒（xfollowing 实测 60~180 秒较稳）
    followDelayMax: 150000,
    followDailyCap: 60,
    followSessionMax: 25,
    followBreakMin: 30,
    followBreakMax: 60,
    followBackCheckDays: 3, // 关注后 N 天未回关 → 列入取关建议（≥3 天可避开 follow churn 检测）
    warmupMode: true, // 新号预热：工具启用前 3 天关注上限压到 20/天
    warmupDays: 3,
    warmupCap: 20,
    activeHoursStart: 8, // 只在这些小时里执行自动操作（本地时间）
    activeHoursEnd: 24,
    allowFollowBack: true, // 对方已关注你时，自动关注流程是否回关
    // ---- 风控保护 ----
    microBreakChance: 0.06, // 每次操作后 6% 概率追加 2~5 分钟随机长休（打破机械节奏）
    microBreakMin: 120000,
    microBreakMax: 300000,
    consecutiveFailSleepMin: 15, // 连续失败 3 次 → 休眠分钟数
    hardBlockSleepMin: 60, // 遇到 226/429 等硬限制 → 休眠分钟数
    smallAccountScale: true, // 关注数 < 200 的小账号，上限打 5 折（小账号风控阈值更低）
    smallAccountThreshold: 200,
    // ---- 采集（获客） ----
    searchRotateMin: 30, // 关键词轮换秒数（随机范围）
    searchRotateMax: 60,
    scanIntervalSec: 5, // 每个关键词页面停留扫描间隔
    collectMentions: true, // 采集帖子里 @ 的用户
    collectVerifiedFollowers: true, // 采集互关对象的蓝V粉丝
    vfUsersToScan: 5, // 每次从几个互关对象的粉丝页采集
    // ---- 通用 ----
    onlyBlue: true,
    autoFollowEnabled: false, // 自动关注默认关，手动批量开
    theme: 'auto',
  };
  XF.DEFAULTS = DEFAULTS;

  // ================= 存储 =================
  let viewerId = null;
  XF.getViewerId = () => viewerId;

  const stateKey = () => 'xfmc_' + viewerId;

  function defaultState() {
    return {
      following: {}, // uid -> user（最近一次关注扫描）
      followers: {}, // uid -> user（最近一次粉丝扫描）
      mutualBaseline: {}, // 上次完整扫描时互关的人
      unfollowedMe: {}, // uid -> user+detectedAt（取关了你）
      history: [], // [{date, ids:[...]}] 每日新发现记录
      ignored: {}, // uid -> 1
      followLog: {}, // uid -> {at, sn, status:'followed'|'unfollowed'|'skipped', checkedAt}
      unfollowLog: [], // [{uid, sn, at}] 取关恢复日志（7 天内可回关）
      candidates: {}, // uid -> {sn,name,blue,followers,source,queuedAt,status}
      keywords: ['互关', '回关'],
      quota: { day: today(), follows: 0, unfollows: 0 },
      toolStats: { firstUseAt: 0, totalFollows: 0, totalUnfollows: 0 },
      lastScanAt: 0,
      lastFollowingCount: 0,
      lastFollowersCount: 0,
      scanIncomplete: false,
    };
  }
  XF.defaultState = defaultState;

  let S = null; // 当前账号状态
  XF.getState = () => S;

  async function loadState() {
    const key = stateKey();
    const r = await chrome.storage.local.get([key, 'xfmc_settings']);
    const st = Object.assign(defaultState(), r[key] || {});
    // 跨天重置配额
    if (!st.quota || st.quota.day !== today()) st.quota = { day: today(), follows: 0, unfollows: 0 };
    // 取关恢复日志只保留 30 天
    const cut = Date.now() - 30 * 86400e3;
    st.unfollowLog = (st.unfollowLog || []).filter((x) => x.at > cut);
    S = st;
    XF.setState = (ns) => {
      S = ns;
    };
    XF.saveState = () => chrome.storage.local.set({ [key]: S });
    return st;
  }
  XF.loadState = loadState;

  // ---- 设置 ----
  let settings = { ...DEFAULTS };
  XF.getSettings = () => settings;
  XF.setSetting = async (k, v) => {
    settings[k] = v;
    await chrome.storage.local.set({ xfmc_settings: settings });
  };
  XF.resetSettings = async () => {
    settings = { ...DEFAULTS };
    await chrome.storage.local.set({ xfmc_settings: settings });
  };

  async function loadSettings() {
    const r = await chrome.storage.local.get('xfmc_settings');
    settings = Object.assign({ ...DEFAULTS }, (r.xfmc_settings || {}));
    return settings;
  }
  XF.loadSettings = loadSettings;

  // ---- 配额 ----
  function quotaFor(kind) {
    const st = XF.getState();
    if (!st.quota || st.quota.day !== today()) st.quota = { day: today(), follows: 0, unfollows: 0 };
    const set = XF.getSettings();
    let cap = kind === 'follow' ? set.followDailyCap : set.unfollowDailyCap;
    // 新号预热
    if (kind === 'follow' && set.warmupMode && st.toolStats.firstUseAt) {
      const days = (Date.now() - st.toolStats.firstUseAt) / 86400e3;
      if (days < set.warmupDays) cap = Math.min(cap, set.warmupCap);
    }
    // 小账号降额
    if (set.smallAccountScale && st.lastFollowingCount && st.lastFollowingCount < set.smallAccountThreshold)
      cap = Math.ceil(cap * 0.5);
    const used = kind === 'follow' ? st.quota.follows : st.quota.unfollows;
    return { cap, used, left: Math.max(0, cap - used) };
  }
  XF.quotaFor = quotaFor;
  XF.bumpQuota = (kind) => {
    const st = XF.getState();
    if (!st.quota || st.quota.day !== today()) st.quota = { day: today(), follows: 0, unfollows: 0 };
    if (kind === 'follow') st.quota.follows++;
    else st.quota.unfollows++;
    if (kind === 'follow') st.toolStats.totalFollows++;
    else st.toolStats.totalUnfollows++;
  };

  // ================= 与页面脚本（inject.js）通信 =================
  const pending = new Map();
  let seq = 0;
  let pageReady = false;
  const readyWaiters = [];
  XF.isPageReady = () => pageReady;
  XF.whenPageReady = () => (pageReady ? Promise.resolve() : new Promise((r) => readyWaiters.push(r)));

  function callPage(type, data = {}) {
    return new Promise((resolve) => {
      const reqId = ++seq;
      pending.set(reqId, resolve);
      window.postMessage({ source: SRC_IN, type, reqId, ...data }, location.origin);
      // 120 秒无响应超时（扫描类任务有自己的进度消息，不走这里）
      setTimeout(() => {
        if (pending.has(reqId)) {
          pending.delete(reqId);
          resolve({ ok: false, error: '页面无响应（inject.js 未就绪？）' });
        }
      }, 120000);
    });
  }
  XF.callPage = callPage;

  window.addEventListener('message', (e) => {
    if (e.source !== window || !e.data || e.data.source !== SRC_OUT) return;
    const d = e.data;
    if (d.type === 'ready') {
      pageReady = true;
      while (readyWaiters.length) readyWaiters.shift()();
      return;
    }
    if (d.type === 'progress' || d.type === 'scanDone' || d.type === 'searchDone') {
      XF.onPageEvent && XF.onPageEvent(d);
      return;
    }
    if (d.reqId && pending.has(d.reqId)) {
      pending.get(d.reqId)(d);
      pending.delete(d.reqId);
    }
  });

  function injectScript() {
    if (document.getElementById('xfmc-inject')) return;
    const s = document.createElement('script');
    s.id = 'xfmc-inject';
    s.src = chrome.runtime.getURL('inject.js');
    (document.head || document.documentElement).appendChild(s);
    s.remove();
  }
  XF.injectScript = injectScript;

  // ================= 身份识别 =================
  function getViewerIdFromCookie() {
    const m = document.cookie.match(/(?:^|;\s*)twid=([^;]+)/);
    if (!m) return null;
    try {
      const mm = decodeURIComponent(m[1]).match(/u=(\d+)/);
      return mm ? mm[1] : null;
    } catch {
      return null;
    }
  }
  function getMyHandle() {
    const a = document.querySelector('a[data-testid="AppTabBar_Profile_Link"]');
    return a ? a.getAttribute('href').replace(/^\//, '') : null;
  }
  XF.getMyHandle = getMyHandle;

  XF.identifyViewer = async function () {
    for (let i = 0; i < 20 && !(viewerId = getViewerIdFromCookie()); i++) await sleep(500);
    if (!viewerId) {
      // cookie 拿不到时走接口
      await XF.whenPageReady();
      const r = await callPage('verifyCredential');
      if (r.ok) viewerId = r.id;
    }
    return viewerId;
  };

  // ================= 主题跟随 =================
  function toRgb(c) {
    if (!c) return null;
    if (c[0] === '#') {
      const hex = c.length === 4 ? c.replace(/\w/g, (x) => x + x).slice(1) : c.slice(1, 7);
      const n = parseInt(hex, 16);
      return isNaN(n) ? null : [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m = c.match(/[\d.]+/g);
    if (!m || m.length < 3) return null;
    if (m.length >= 4 && +m[3] < 0.5) return null;
    return m.slice(0, 3).map(Number);
  }
  let themeRaf = 0;
  const scheduleTheme = () => {
    if (themeRaf) return;
    themeRaf = requestAnimationFrame(() => {
      themeRaf = 0;
      applyTheme();
    });
  };
  function isDarkPage() {
    const set = XF.getSettings();
    if (set.theme === 'dark') return true;
    if (set.theme === 'light') return false;
    const meta = document.querySelector('meta[name="theme-color"]');
    for (const c of [getComputedStyle(document.body).backgroundColor, meta && meta.content]) {
      const rgb = toRgb(c);
      if (rgb) return 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2] < 128;
    }
    return matchMedia('(prefers-color-scheme: dark)').matches;
  }
  function applyTheme() {
    const root = document.getElementById('xfmc-root');
    if (root) root.classList.toggle('xfmc-dark', isDarkPage());
  }
  XF.applyTheme = applyTheme;
  XF.scheduleTheme = scheduleTheme;

  // ================= 日志（终端风格，内存环形 + 落盘最近 200 条） =================
  const LOG_MAX = 500;
  const logs = [];
  XF.getLogs = () => logs;
  XF.log = function (level, msg) {
    const entry = { t: Date.now(), level, msg: String(msg) };
    logs.push(entry);
    if (logs.length > LOG_MAX) logs.shift();
    XF.onLog && XF.onLog(entry);
    const st = XF.getState();
    if (st) {
      st.logs = st.logs || [];
      st.logs.push(entry);
      if (st.logs.length > 200) st.logs = st.logs.slice(-200);
      chrome.storage.local.set({ [stateKey()]: st }).catch(() => {});
    }
    const tag = { info: '', ok: '✓ ', warn: '⚠ ', err: '✗ ' }[level] || '';
    console[level === 'err' ? 'error' : level === 'warn' ? 'warn' : 'log'](`[X互关管家] ${tag}${msg}`);
  };

  // ================= DOM 兜底标签页（xfmc_auto 参数） =================
  // background 打开的兜底标签页：URL 带 ?xfmc_auto=<reqId>:<action>:<userId>
  const autoParam = new URLSearchParams(location.search).get('xfmc_auto');
  if (autoParam) {
    const [reqId, action, userId] = autoParam.split(':');
    (async () => {
      const waitFor = async (sel, ms) => {
        const end = Date.now() + ms;
        while (Date.now() < end) {
          const el = document.querySelector(sel);
          if (el) return el;
          await sleep(250);
        }
        return null;
      };
      let result;
      try {
        if (action === 'unfollow') {
          const btn = await waitFor(`[data-testid="${userId}-unfollow"]`, 20000);
          if (!btn) {
            result = document.querySelector(`[data-testid="${userId}-follow"]`)
              ? { ok: true, note: '本来就没关注' }
              : { ok: false, error: '找不到「正在关注」按钮' };
          } else {
            btn.click();
            const confirmBtn = await waitFor('[data-testid="confirmationSheetConfirm"]', 6000);
            if (confirmBtn) confirmBtn.click();
            const done = await waitFor(`[data-testid="${userId}-follow"]`, 10000);
            result = done ? { ok: true } : { ok: false, error: '点击后未生效' };
          }
        } else {
          // follow
          const btn = await waitFor(`[data-testid="${userId}-follow"]`, 20000);
          if (!btn) {
            result = document.querySelector(`[data-testid="${userId}-unfollow"]`)
              ? { ok: true, note: '本来就已关注' }
              : { ok: false, error: '找不到「关注」按钮' };
          } else {
            btn.click();
            const done = await waitFor(`[data-testid="${userId}-unfollow"]`, 10000);
            result = done ? { ok: true } : { ok: false, error: '点击后未生效' };
          }
        }
      } catch (e) {
        result = { ok: false, error: String(e) };
      }
      await chrome.storage.local.set({ ['xfmc_tabres_' + reqId]: result });
      chrome.runtime.sendMessage({ type: 'tabResult', reqId, result }).catch(() => {});
    })();
  }

  // 启动注入
  injectScript();
})();