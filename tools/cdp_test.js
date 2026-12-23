#!/usr/bin/env node
// CDP 实测：headless Chrome + 测试版扩展，验证用户报的三个 bug 场景 + 布局 + 回归
// 运行前提：headless Chrome 已带 --remote-debugging-port=9223 --load-extension=/tmp/xfmc-test 启动
'use strict';
const fs = require('fs');

const PORT = 9223;
const SHOTS = '/tmp/xfmc-shots';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};

async function getTargets() {
  const r = await fetch(`http://127.0.0.1:${PORT}/json/list`);
  return r.json();
}

class CDP {
  constructor(ws) {
    this.ws = ws;
    this.id = 0;
    this.pending = new Map();
    this.events = [];
    this.eventWaiters = [];
    ws.onmessage = (ev) => {
      const m = JSON.parse(ev.data);
      if (m.id && this.pending.has(m.id)) {
        const { resolve, reject } = this.pending.get(m.id);
        this.pending.delete(m.id);
        m.error ? reject(new Error(m.error.message)) : resolve(m.result);
      } else if (m.method) {
        this.events.push(m);
        this.eventWaiters = this.eventWaiters.filter((w) => {
          if (w.method === m.method) { w.resolve(m.params); return false; }
          return true;
        });
      }
    };
  }
  static async connect(wsUrl) {
    const ws = new WebSocket(wsUrl);
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = () => rej(new Error('ws error')); });
    return new CDP(ws);
  }
  send(method, params = {}) {
    const id = ++this.id;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
      setTimeout(() => { if (this.pending.has(id)) { this.pending.delete(id); reject(new Error(method + ' timeout')); } }, 20000);
    });
  }
  async eval(expression, { awaitPromise = true } = {}) {
    const r = await this.send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise });
    if (r.exceptionDetails) throw new Error('eval: ' + JSON.stringify(r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  }
  async waitEvent(method, ms = 8000) {
    const existing = this.events.find((e) => e.method === method);
    if (existing) { this.events = this.events.filter((e) => e !== existing); return existing.params; }
    return new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(method + ' event timeout')), ms);
      this.eventWaiters.push({ method, resolve: (p) => { clearTimeout(t); resolve(p); } });
    });
  }
  async shot(file) {
    const r = await this.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${SHOTS}/${file}`, Buffer.from(r.data, 'base64'));
    console.log('  截图:', file);
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 页面内检测函数（字符串注入）
const DETECT = `(() => {
  const root = document.getElementById('xfmc-root');
  const q = (s) => (root ? root.querySelectorAll(s).length : 0);
  return {
    hasRoot: !!root,
    roots: document.querySelectorAll('#xfmc-root').length,
    docks: document.querySelectorAll('.xfmc-dock').length,
    fabs: document.querySelectorAll('.xfmc-fab').length,
    panels: document.querySelectorAll('.xfmc-panel').length,
    cards: document.querySelectorAll('.xfmc-hcard').length,
    panelHidden: root ? (root.querySelector('.xfmc-panel')||{}).hidden : null,
    dark: root ? root.classList.contains('xfmc-dark') : null,
    tabs: root ? [...root.querySelectorAll('.xfmc-tabs button')].map(b => ({ label: b.textContent, on: b.classList.contains('on') })) : [],
    rows: root ? root.querySelectorAll('.xfmc-row').length : 0,
    theme: (window.__XF && window.__XF.getSettings) ? window.__XF.getSettings().theme : null,
    errs: window.__xfmcErrs || [],
  };
})()`;

// 遮挡检测：tab 按钮中心点的最上层元素是不是它自己
const OCCLUDE = `(() => {
  const root = document.getElementById('xfmc-root');
  const out = [];
  for (const b of root.querySelectorAll('.xfmc-tabs button')) {
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    out.push({ label: b.textContent, occluded: !(top === b || b.contains(top)), topTag: top ? (top.className || top.tagName) : 'null' });
  }
  return out;
})()`;

(async () => {
  const targets = await getTargets();
  const page = targets.find((t) => t.type === 'page' && t.url.includes('x.com'));
  if (!page) throw new Error('没找到 x.com 页面 target');
  const sw = targets.find((t) => t.type === 'service_worker' && t.url.endsWith('/background.js'));

  const cdp = await CDP.connect(page.webSocketDebuggerUrl);
  await cdp.send('Runtime.enable');
  await cdp.send('Page.enable');
  await cdp.send('Log.enable');
  const consoleErrors = [];
  cdp.ws.addEventListener('message', (ev) => {
    const m = JSON.parse(ev.data);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error')
      consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error')
      consoleErrors.push(m.params.entry.text);
  });

  console.log('\n=== A. 加载与基线 ===');
  let d = null;
  for (let i = 0; i < 30; i++) {
    d = await cdp.eval(DETECT, { awaitPromise: false });
    if (d && d.hasRoot && d.fabs > 0) break;
    await sleep(500);
  }
  ok('扩展 UI 已构建（#xfmc-root 存在）', d.hasRoot);
  ok('页面只有 1 个 #xfmc-root', d.roots === 1, '实际 ' + d.roots);
  ok('只有 1 个浮窗按钮（dock/fab）', d.docks === 1 && d.fabs === 1, `dock=${d.docks} fab=${d.fabs}`);
  ok('只有 1 个面板', d.panels === 1, '实际 ' + d.panels);
  ok('只有 1 张悬停卡', d.cards === 1, '实际 ' + d.cards);
  ok('无 JS 错误', d.errs.length === 0, d.errs.slice(0, 3).join(' | '));

  console.log('\n=== B. 打开面板 ===');
  await cdp.eval(`document.querySelector('.xfmc-fab').click()`);
  await sleep(400);
  d = await cdp.eval(DETECT, { awaitPromise: false });
  ok('面板已显示', d.panelHidden === false);
  ok('打开后仍只有 1 套 dock/panel/card', d.docks === 1 && d.panels === 1 && d.cards === 1,
    `dock=${d.docks} panel=${d.panels} card=${d.cards}`);

  console.log('\n=== C. 顶栏遮挡检测（bug：最上面那栏被遮挡无法选择） ===');
  let occ = await cdp.eval(OCCLUDE);
  const badOcc = occ.filter((o) => o.occluded);
  ok('6 个 tab 均无遮挡、可点击', badOcc.length === 0,
    badOcc.length ? badOcc.map((o) => `${o.label}←${o.topTag}`).join('; ') : occ.map((o) => o.label).join(','));

  console.log('\n=== D. tab 切换 ===');
  const tabLabels = d.tabs.map((t) => t.label);
  let tabOk = true;
  for (let i = 0; i < tabLabels.length; i++) {
    await cdp.eval(`document.querySelectorAll('.xfmc-tabs button')[${i}].click()`);
    await sleep(250);
    const st = await cdp.eval(DETECT, { awaitPromise: false });
    const onLabels = st.tabs.filter((t) => t.on).map((t) => t.label);
    if (onLabels.length !== 1 || onLabels[0] !== tabLabels[i]) { tabOk = false; console.log('  tab 异常:', tabLabels[i], '→', onLabels); }
  }
  ok('逐个点击 6 个 tab，高亮唯一且正确', tabOk, tabLabels.join('/'));

  console.log('\n=== E. 主题切换（bug：需要点击多次） ===');
  await cdp.eval(`document.querySelectorAll('.xfmc-tabs button')[0].click()`);
  let before = (await cdp.eval(DETECT, { awaitPromise: false })).dark;
  await cdp.eval(`document.querySelector('.xfmc-x[title="深浅色切换"]').click()`);
  await sleep(300);
  let after1 = (await cdp.eval(DETECT, { awaitPromise: false })).dark;
  ok('第 1 次点击主题按钮，深浅色立即翻转', before !== after1, `${before} → ${after1}`);
  await cdp.eval(`document.querySelector('.xfmc-x[title="深浅色切换"]').click()`);
  await sleep(300);
  let after2 = (await cdp.eval(DETECT, { awaitPromise: false })).dark;
  ok('第 2 次点击翻回', after2 === before, `${after1} → ${after2}`);
  // 等 2 秒（X 页面 MutationObserver 会不会把主题冲掉）
  await sleep(2000);
  let stable = (await cdp.eval(DETECT, { awaitPromise: false })).dark;
  ok('2 秒后主题保持稳定（不被页面 DOM 变动冲掉）', stable === after2);
  await cdp.shot(after2 ? 'panel-dark.png' : 'panel-light.png');

  console.log('\n=== F. 种子数据 → 行布局 ===');
  if (sw) {
    const swc = await CDP.connect(sw.webSocketDebuggerUrl);
    await swc.send('Runtime.enable');
    const today = new Date().toISOString().slice(0, 10);
    await swc.eval(`chrome.storage.local.set({'xfmc_null': ${JSON.stringify({
      following: {
        '1': { id: '1', screen_name: 'alice', name: 'Alice 蓝V测试', blue: true, verifiedType: 'Blue', followers: 123456, followedBy: true, followingCount: 300, bio: '互关测试账号', avatar: '' },
        '2': { id: '2', screen_name: 'bob', name: 'Bob 未回关', blue: true, followers: 6789, followedBy: false, followingCount: 0, interstitial: '' },
        '3': { id: '3', screen_name: 'carol', name: 'Carol 受限', blue: false, followers: 12, followedBy: false, followingCount: 0, interstitial: 'timeout' },
      },
      unfollowedMe: { '2': { id: '2', screen_name: 'bob', name: 'Bob 未回关', blue: true, followers: 6789, followedBy: false, followingCount: 0, detectedAt: Date.now() } },
      followers: { '4': { id: '4', screen_name: 'dave', name: 'Dave 回关候选', blue: true, followers: 99999, followingCount: 5 } },
      candidates: { '5': { id: '5', screen_name: 'erin', name: 'Erin 候选', blue: true, followers: 5000, source: '搜索:互关', queuedAt: Date.now(), status: 'new', note: '' } },
      ignored: {}, followLog: {}, unfollowLog: [], history: [],
      keywords: ['互关', '回关'],
      quota: { day: today, follows: 3, unfollows: 2 },
      toolStats: { firstUseAt: Date.now() - 86400e3, totalFollows: 3, totalUnfollows: 2 },
      lastScanAt: Date.now(), lastFollowingCount: 3, lastFollowersCount: 1,
      logs: [{ t: Date.now(), level: 'info', msg: '种子数据已加载' }],
    })}})`);
    await cdp.send('Page.reload');
    await sleep(4000);
    for (let i = 0; i < 20; i++) {
      d = await cdp.eval(DETECT, { awaitPromise: false });
      if (d.hasRoot) break;
      await sleep(500);
    }
    await cdp.eval(`document.querySelector('.xfmc-fab').click()`);
    await sleep(500);
    d = await cdp.eval(DETECT, { awaitPromise: false });
    ok('种子数据下面板有行渲染', d.rows >= 3, 'rows=' + d.rows);
    ok('重载后仍只有 1 个 dock', d.docks === 1, '实际 ' + d.docks);
    await cdp.shot('rows-following.png');
    // 粉丝页 + 获客页截图
    await cdp.eval(`document.querySelectorAll('.xfmc-tabs button')[2].click()`);
    await sleep(300);
    await cdp.shot('rows-followers.png');
    await cdp.eval(`document.querySelectorAll('.xfmc-tabs button')[3].click()`);
    await sleep(300);
    await cdp.shot('rows-collect.png');
    swc.ws.close();
  } else {
    ok('找到扩展 service worker target（用于种子数据）', false);
  }

  console.log('\n=== G. 关闭→重开 回归（bug：多个小标） ===');
  if (sw) {
    const swc = await CDP.connect(sw.webSocketDebuggerUrl);
    await swc.send('Runtime.enable');
    await swc.eval(`chrome.storage.local.set({ xfmc_enabled: { xfmc_enabled: false } })`);
    await sleep(800);
    let dOff = await cdp.eval(DETECT, { awaitPromise: false });
    ok('关闭后 root 从页面移除', !dOff.hasRoot || dOff.roots === 0, 'roots=' + dOff.roots);
    await swc.eval(`chrome.storage.local.set({ xfmc_enabled: { xfmc_enabled: true } })`);
    await sleep(1500);
    let dOn = await cdp.eval(DETECT, { awaitPromise: false });
    ok('重开后 dock/panel/card 各只有 1 个（不叠加）',
      dOn.docks === 1 && dOn.panels === 1 && dOn.cards === 1 && dOn.roots === 1,
      `root=${dOn.roots} dock=${dOn.docks} panel=${dOn.panels} card=${dOn.cards}`);
    await cdp.eval(`document.querySelector('.xfmc-fab').click()`);
    await sleep(400);
    occ = await cdp.eval(OCCLUDE);
    ok('重开后 tab 仍无遮挡', occ.every((o) => !o.occluded));
    await cdp.shot('after-reopen.png');
    swc.ws.close();
  }

  console.log('\n=== H. 最终错误检查 ===');
  d = await cdp.eval(DETECT, { awaitPromise: false });
  ok('全程无 JS 运行时错误', d.errs.length === 0, d.errs.slice(0, 3).join(' | '));
  const realConsoleErrors = consoleErrors.filter((e) => !/favicon|DevTools|autofill|third-party/i.test(e));
  ok('控制台无相关错误', realConsoleErrors.length === 0, realConsoleErrors.slice(0, 3).join(' | '));

  const failed = results.filter((r) => !r.pass);
  console.log(`\n===== 结果：${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) {
    console.log('失败项：');
    failed.forEach((f) => console.log(' -', f.name, f.extra));
  }
  cdp.ws.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error('CDP 测试异常:', e);
  process.exit(2);
});