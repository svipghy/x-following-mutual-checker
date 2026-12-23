#!/usr/bin/env node
// 冒烟测试：用 stub 模拟浏览器环境，按 manifest 顺序加载扩展脚本，
// 验证：加载不崩、六个 tab 全部渲染不崩、core↔inject 消息往返、身份识别。
// 运行：node tools/smoke_test.js
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

// ---------- DOM stub ----------
let elCount = 0;
function makeEl(tag) {
  const el = {
    tagName: String(tag).toUpperCase(),
    _id: ++elCount,
    children: [],
    parentElement: null,
    style: {},
    dataset: {},
    attributes: {},
    __handlers: {},
    isConnected: false,
    hidden: false,
    value: '',
    checked: false,
    scrollTop: 0,
    scrollLeft: 0,
    offsetHeight: 600,
    offsetWidth: 400,
    textContent: '',
    className: '',
    classList: {
      _s: new Set(),
      add(c) { this._s.add(c); },
      remove(c) { this._s.delete(c); },
      contains(c) { return this._s.has(c); },
      toggle(c, f) {
        const on = f === undefined ? !this._s.has(c) : !!f;
        on ? this._s.add(c) : this._s.delete(c);
        return on;
      },
    },
    setAttribute(k, v) { this.attributes[k] = String(v); if (k === 'id') this.id = String(v); },
    getAttribute(k) { return this.attributes[k] ?? null; },
    removeAttribute(k) { delete this.attributes[k]; },
    addEventListener(t, fn) { (this.__handlers[t] = this.__handlers[t] || []).push(fn); },
    removeEventListener() {},
    append(...kids) { for (const k of kids) { k.parentElement = this; this.children.push(k); k.isConnected = this.isConnected; } },
    appendChild(kid) { this.append(kid); return kid; },
    prepend(...kids) { for (const k of kids) { k.parentElement = this; this.children.unshift(k); } },
    replaceChildren(...kids) { this.children = []; this.append(...kids); },
    remove() { this.isConnected = false; if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    contains() { return false; },
    getBoundingClientRect() { return { top: 0, left: 0, bottom: 100, right: 100, width: 100, height: 100 }; },
    setPointerCapture() {},
    focus() {},
    click() { (this.__handlers.click || []).forEach((f) => f({ target: this, preventDefault() {} })); },
    scrollBy() {},
    scrollTo() {},
  };
  return el;
}

const documentEl = makeEl('html');
const headEl = makeEl('head');
const bodyEl = makeEl('body');
bodyEl.isConnected = true;

const documentStub = {
  documentElement: documentEl,
  head: headEl,
  body: bodyEl,
  scripts: [],
  cookie: 'twid=u%3D123456; ct0=stubct0',
  createElement: (t) => makeEl(t),
  createElementNS: (ns, t) => makeEl(t),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t), parentElement: null }),
  getElementById: (id) => (id === 'xfmc-root' ? null : null),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener() {},
  scrollingElement: bodyEl,
};

// ---------- chrome stub ----------
const store = { xfmc_enabled: { xfmc_enabled: true } };
const storageListeners = [];
const chromeStub = {
  storage: {
    local: {
      async get(keys) {
        if (keys === undefined) return { ...store };
        const list = Array.isArray(keys) ? keys : [keys];
        const out = {};
        for (const k of list) if (k in store) out[k] = store[k];
        return out;
      },
      async set(obj) { Object.assign(store, obj); },
      async remove(keys) { for (const k of (Array.isArray(keys) ? keys : [keys])) delete store[k]; },
    },
    onChanged: { addListener: (fn) => storageListeners.push(fn) },
  },
  runtime: {
    getURL: (p) => 'chrome-extension://stub/' + p,
    sendMessage: async () => ({ ok: false, error: 'stub' }),
    onMessage: { addListener() {} },
    onInstalled: { addListener() {} },
  },
  action: {
    setBadgeText: async () => {},
    setBadgeBackgroundColor: async () => {},
    onClicked: { addListener() {} },
  },
  tabs: {
    create: async () => ({ id: 1 }),
    query: async () => [],
    remove: async () => {},
  },
};

// ---------- window / globals ----------
const msgListeners = [];
const win = globalThis;
win.window = win;
win.top = win;
win.innerWidth = 1280;
win.innerHeight = 800;
win.document = documentStub;
win.chrome = chromeStub;
win.location = { origin: 'https://x.com', pathname: '/home', search: '', href: 'https://x.com/home', lang: 'zh' };
Object.defineProperty(win, 'navigator', { value: { userAgent: 'stub', language: 'zh-CN' }, configurable: true });
win.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
win.getComputedStyle = () => ({ backgroundColor: 'rgb(0, 0, 0)' });
win.requestAnimationFrame = (fn) => setTimeout(fn, 0);
win.cancelAnimationFrame = clearTimeout;
win.postMessage = (msg) => { for (const fn of msgListeners) fn({ source: win, data: msg }); };
win.addEventListener = (t, fn) => { if (t === 'message') msgListeners.push(fn); };
win.removeEventListener = () => {};
win.scrollBy = () => {};
win.scrollTo = () => {};
win.MutationObserver = class { observe() {} disconnect() {} };
win.XMLHttpRequest = class {
  open() {} setRequestHeader() {} send() {} addEventListener() {}
};
win.fetch = async () => ({ ok: true, status: 200, json: async () => ({}), headers: { get: () => null }, clone() { return this; } });
win.localStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } };
win.sessionStorage = { _m: {}, getItem(k) { return this._m[k] ?? null; }, setItem(k, v) { this._m[k] = String(v); }, removeItem(k) { delete this._m[k]; } };
win.Blob = class { constructor() {} };
win.URL = URL;
win.URLSearchParams = URLSearchParams;

// ---------- 加载脚本 ----------
function load(file) {
  const code = fs.readFileSync(path.join(ROOT, file), 'utf8');
  vm.runInThisContext(code, { filename: file });
  console.log('loaded:', file);
}

const errors = [];
process.on('uncaughtException', (e) => { errors.push(e); console.error('UNCAUGHT:', e.message); });

try {
  load('content-core.js');
  load('content-engines.js');
  load('content-ui.js');
  load('inject.js'); // 页面侧引擎（stub 里手动加载，真实环境由 <script src> 注入）
  load('background.js');
} catch (e) {
  console.error('LOAD FAIL:', e);
  process.exit(1);
}

const XF = win.__XF;

(async () => {
  await new Promise((r) => setTimeout(r, 120)); // 等 init/boot 异步链

  const assert = (cond, name) => {
    if (cond) console.log('  ✓', name);
    else { console.error('  ✗', name); errors.push(new Error(name)); }
  };

  console.log('\n[1] 基础');
  assert(!!XF, '__XF 命名空间存在');
  assert(XF.isPageReady(), 'inject.js ready 握手完成');
  assert(XF.getViewerId() === '123456', '身份识别（twid cookie）→ ' + XF.getViewerId());
  assert(!!XF.getState(), '状态已加载');

  console.log('\n[2] core↔inject 消息往返');
  const pong = await XF.callPage('ping');
  assert(pong && pong.type === 'pong', 'ping/pong 往返');

  console.log('\n[3] 种子数据 + 六个 tab 全渲染');
  const st = XF.getState();
  st.following = {
    '1': { id: '1', screen_name: 'alice', name: 'Alice', blue: true, verifiedType: 'Blue', followers: 12345, followedBy: true, followingCount: 300, bio: 'hi', avatar: 'https://x.com/a.jpg' },
    '2': { id: '2', screen_name: 'bob', name: 'Bob', blue: true, followers: 678, followedBy: false, followingCount: 0, interstitial: '' },
    '3': { id: '3', screen_name: 'carol', name: 'Carol', blue: false, followers: null, followedBy: false, followingCount: 12, interstitial: 'timeout' },
  };
  st.unfollowedMe = { '2': { ...st.following['2'], detectedAt: Date.now() } };
  st.followers = { '2': st.following['2'], '4': { id: '4', screen_name: 'dave', name: 'Dave', blue: true, followers: 99, followingCount: 5 } };
  st.candidates = {
    '5': { id: '5', screen_name: 'erin', name: 'Erin', blue: true, followers: 500, source: '搜索:互关', queuedAt: Date.now(), status: 'new', note: '' },
    '6': { id: '6', screen_name: 'frank', name: 'Frank', blue: false, followers: 10, source: '@提及:回关', queuedAt: Date.now(), status: 'followed', note: '' },
  };
  st.followLog = { '2': { at: Date.now() - 86400e3, sn: 'bob', status: 'followed', checkedAt: 0 } };
  st.logs = [{ t: Date.now(), level: 'info', msg: 'smoke test log' }];

  const ui = XF.__ui;
  assert(!!ui, 'UI 钩子可用');
  for (const tab of ['following', 'unfollowed', 'followers', 'collect', 'logs', 'settings']) {
    try {
      ui.setTab(tab);
      ui.render();
      console.log('  ✓ tab 渲染:', tab);
    } catch (e) {
      console.error('  ✗ tab 渲染失败:', tab, '→', e.message);
      errors.push(e);
    }
  }

  console.log('\n[4] 风控引擎');
  const RISK = XF.RISK;
  assert(RISK.activeHourOk() === true || RISK.activeHourOk() === false, '活跃时段判定可调用');
  const gates = RISK.checkGates('unfollow');
  assert(typeof gates.ok === 'boolean', 'checkGates 可调用 → ' + JSON.stringify(gates));
  const q = XF.quotaFor('follow');
  assert(q.cap > 0 && q.left === q.cap, '配额初始化 → ' + JSON.stringify(q));
  const guard = XF.canUnfollow('2'); // 24h 内关注过 → 应拦截
  assert(guard.ok === false, 'churn 防护拦截 24h 内关注对象 → ' + guard.reason);

  console.log('\n[5] 扫描结果应用（基线对比）');
  // 模拟一次完整关注扫描：bob 从互关变成未回关
  st.mutualBaseline = { '1': 1, '2': 1 };
  const scanUsers = [
    { id: '1', screen_name: 'alice', name: 'Alice', blue: true, followers: 12345, followedBy: true, followingCount: 300 },
    { id: '2', screen_name: 'bob', name: 'Bob', blue: true, followers: 678, followedBy: false, followingCount: 0 },
  ];
  // 通过 onPageEvent 走 taskPending 不行（没有挂起任务），直接调内部不行——用引擎公开路径：
  // 这里直接验证 applyScan 的逻辑入口存在即可（完整链路需要真实接口）
  assert(typeof XF.engines.scanFollowing === 'function', 'scanFollowing 存在');
  assert(typeof XF.engines.runUnfollowQueue === 'function', 'runUnfollowQueue 存在');
  assert(typeof XF.engines.startCollection === 'function', 'startCollection 存在');
  assert(typeof XF.engines.checkFollowBacks === 'function', 'checkFollowBacks 存在');

  console.log('\n[6] 回归：关闭→重开 不得叠出第二套 dock/panel/card');
  const fire = (val) => storageListeners.forEach((fn) => fn({ xfmc_enabled: { newValue: { xfmc_enabled: val } } }, 'local'));
  fire(false);
  fire(true);
  const countBy = (cls) => XF.root.children.filter((c) => String(c.className).includes(cls)).length;
  assert(countBy('xfmc-dock') === 1, 'dock 数量 = 1（实际 ' + countBy('xfmc-dock') + '）');
  assert(countBy('xfmc-panel') === 1, 'panel 数量 = 1（实际 ' + countBy('xfmc-panel') + '）');
  assert(countBy('xfmc-hcard') === 1, 'card 数量 = 1（实际 ' + countBy('xfmc-hcard') + '）');
  assert(XF.root.children.length === 3, 'root 子节点 = 3（实际 ' + XF.root.children.length + '）');
  // 重开后六页仍能渲染
  for (const tab of ['following', 'unfollowed', 'followers', 'collect', 'logs', 'settings']) {
    try {
      ui.setTab(tab);
      ui.render();
    } catch (e) {
      console.error('  ✗ 重开后 tab 渲染失败:', tab, '→', e.message);
      errors.push(e);
    }
  }
  console.log('  ✓ 重开后六页渲染通过');

  console.log('\n' + (errors.length ? `FAIL：${errors.length} 个错误` : 'PASS：全部通过'));
  process.exit(errors.length ? 1 : 0);
})();