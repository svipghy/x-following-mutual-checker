#!/usr/bin/env node
// CDP UI 实测：在真实 Chrome 里用 chrome-API 垫片 + 内容脚本注入，验证三个 bug 修复 + 布局
// 前提：headed Chrome 已启动（--remote-debugging-port=9224），且 http://127.0.0.1:8899/ 可访问
'use strict';
const fs = require('fs');

const PORT = 9224;
const PAGE_URL = 'http://127.0.0.1:8899/';
const SHOTS = '/tmp/xfmc-shots';
const TEST_EXT = '/tmp/xfmc-test';
fs.mkdirSync(SHOTS, { recursive: true });

const results = [];
const ok = (name, cond, extra = '') => {
  results.push({ name, pass: !!cond, extra });
  console.log(`${cond ? '✓' : '✗'} ${name}${extra ? ' — ' + extra : ''}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- chrome API 垫片（主世界） ----------
const SHIM = `
window.__shimErrors = [];
window.__shimReport = function (msg) {
  window.__shimErrors.push(msg);
  let d = document.getElementById('xfmc-err-banner');
  if (!d) {
    d = document.createElement('div');
    d.id = 'xfmc-err-banner';
    d.style.cssText = 'position:fixed;top:0;left:0;z-index:2147483647;background:#b00020;color:#fff;font:12px monospace;padding:4px 8px;max-width:92vw';
    (document.body || document.documentElement).append(d);
  }
  d.textContent = 'JS错误 ' + window.__shimErrors.length + '：' + window.__shimErrors.slice(-2).join(' | ');
};
window.addEventListener('error', (e) => window.__shimReport(String((e && e.message) || e)));
window.addEventListener('unhandledrejection', (e) => window.__shimReport('unhandled: ' + ((e.reason && e.reason.message) || e.reason)));

(function () {
  const KEY = 'xfmc_shim_store';
  const read = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const write = (s) => localStorage.setItem(KEY, JSON.stringify(s));
  window.chrome = window.chrome || {};
  window.chrome.storage = {
    local: {
      async get(keys) {
        const s = read();
        if (keys === undefined || keys === null) return { ...s };
        const list = Array.isArray(keys) ? keys : typeof keys === 'string' ? [keys] : Object.keys(keys);
        const out = {};
        for (const k of list) if (k in s) out[k] = s[k];
        return out;
      },
      async set(obj) { const s = read(); Object.assign(s, obj); write(s); },
      async remove(keys) { const s = read(); for (const k of Array.isArray(keys) ? keys : [keys]) delete s[k]; write(s); },
    },
    onChanged: { addListener(fn) { (window.__shimListeners = window.__shimListeners || []).push(fn); } },
  };
  window.chrome.runtime = {
    getURL: (p) => 'http://127.0.0.1:8899/ext/' + p,
    sendMessage: async () => ({ ok: false, error: 'shim 环境无后台' }),
    onMessage: { addListener() {} },
    onInstalled: { addListener() {} },
  };
  window.chrome.action = { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, onClicked: { addListener() {} } };
  window.chrome.tabs = { create: async () => ({}), query: async () => [], remove: async () => {} };
  window.__shimFire = (changes) => { (window.__shimListeners || []).forEach((fn) => fn(changes, 'local')); };
})();
`;

function combinedSource() {
  const files = ['content-core.js', 'content-engines.js', 'content-ui.js'];
  return SHIM + '\n' + files.map((f) => fs.readFileSync(`${TEST_EXT}/${f}`, 'utf8')).join('\n;\n');
}

const DETECT = `(() => {
  const root = document.getElementById('xfmc-root');
  const panel = root ? root.querySelector('.xfmc-panel') : null;
  return {
    hasRoot: !!root,
    roots: document.querySelectorAll('#xfmc-root').length,
    docks: document.querySelectorAll('.xfmc-dock').length,
    fabs: document.querySelectorAll('.xfmc-fab').length,
    panels: document.querySelectorAll('.xfmc-panel').length,
    cards: document.querySelectorAll('.xfmc-hcard').length,
    panelHidden: panel ? panel.hidden : null,
    dark: root ? root.classList.contains('xfmc-dark') : null,
    tabs: root ? [...root.querySelectorAll('.xfmc-tabs button')].map(b => ({ label: b.textContent, on: b.classList.contains('on') })) : [],
    rows: root ? root.querySelectorAll('.xfmc-row').length : 0,
    footText: root && root.querySelector('.xfmc-foot') ? root.querySelector('.xfmc-foot').textContent : '',
    riskText: root && root.querySelector('.xfmc-risk') ? root.querySelector('.xfmc-risk').textContent : '',
    errs: window.__shimErrors || [],
    xfErrs: window.__xfmcErrs || [],
  };
})()`;

const OCCLUDE = `(() => {
  const root = document.getElementById('xfmc-root');
  const out = [];
  for (const b of root.querySelectorAll('.xfmc-tabs button')) {
    const r = b.getBoundingClientRect();
    const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    out.push({ label: b.textContent, occluded: !(top === b || b.contains(top)), topTag: top ? String(top.className || top.tagName).slice(0, 30) : 'null' });
  }
  return out;
})()`;

const SEED = {
  following: {
    '1': { id: '1', screen_name: 'alice', name: 'Alice 蓝V互关', blue: true, verifiedType: 'Blue', followers: 123456, followedBy: true, followingCount: 300, bio: '互关测试账号', avatar: '' },
    '2': { id: '2', screen_name: 'bob', name: 'Bob 未回关', blue: true, followers: 6789, followedBy: false, followingCount: 0, interstitial: '' },
    '3': { id: '3', screen_name: 'carol', name: 'Carol 账号受限', blue: false, followers: 12, followedBy: false, followingCount: 0, interstitial: 'timeout' },
  },
  unfollowedMe: { '2': { id: '2', screen_name: 'bob', name: 'Bob 未回关', blue: true, followers: 6789, followedBy: false, followingCount: 0, detectedAt: Date.now() } },
  followers: { '4': { id: '4', screen_name: 'dave', name: 'Dave 回关候选', blue: true, followers: 99999, followingCount: 5 } },
  candidates: { '5': { id: '5', screen_name: 'erin', name: 'Erin 候选', blue: true, followers: 5000, source: '搜索:互关', queuedAt: Date.now(), status: 'new', note: '' } },
  ignored: {}, followLog: {}, unfollowLog: [], history: [],
  keywords: ['互关', '回关'],
  quota: { day: new Date().toISOString().slice(0, 10), follows: 3, unfollows: 2 },
  toolStats: { firstUseAt: Date.now() - 86400e3, totalFollows: 3, totalUnfollows: 2 },
  lastScanAt: Date.now(), lastFollowingCount: 3, lastFollowersCount: 1,
  logs: [{ t: Date.now(), level: 'info', msg: '种子数据已加载' }],
};

(async () => {
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json();
  let page = targets.find((t) => t.type === 'page' && t.url.startsWith(PAGE_URL));
  if (!page) throw new Error('没找到测试页 target（先打开 ' + PAGE_URL + '）');

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) {
      const { resolve, reject } = pending.get(m.id);
      pending.delete(m.id);
      m.error ? reject(new Error(m.error.message)) : resolve(m.result);
    } else if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') {
      consoleErrors.push(m.params.args.map((a) => a.value || a.description || '').join(' '));
    } else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') {
      consoleErrors.push(m.params.entry.text);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const i = ++id;
      pending.set(i, { resolve, reject });
      ws.send(JSON.stringify({ id: i, method, params }));
      setTimeout(() => { if (pending.has(i)) { pending.delete(i); reject(new Error(method + ' 超时')); } }, 20000);
    });
  const ev = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.exceptionDetails) throw new Error('eval: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
    return r.result.value;
  };
  const shot = async (file) => {
    const r = await send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(`${SHOTS}/${file}`, Buffer.from(r.data, 'base64'));
    console.log('  📷', file);
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Log.enable');

  console.log('\n=== 0. 注入测试脚本 ===');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: combinedSource() });
  // 种子数据写入垫片存储
  await ev(`localStorage.setItem('xfmc_shim_store', JSON.stringify({ xfmc_null: ${JSON.stringify(SEED)} }))`);
  await send('Page.reload');
  await sleep(2500);

  let d = null;
  for (let i = 0; i < 20; i++) {
    d = await ev(DETECT);
    if (d.hasRoot) break;
    await sleep(500);
  }

  console.log('\n=== A. 加载与唯一性（bug：右下角多个小标） ===');
  ok('UI 已构建', d.hasRoot);
  ok('页面只有 1 个 #xfmc-root', d.roots === 1, '实际 ' + d.roots);
  ok('只有 1 个浮窗按钮', d.docks === 1 && d.fabs === 1, `dock=${d.docks} fab=${d.fabs}`);
  ok('只有 1 个面板', d.panels === 1, '实际 ' + d.panels);
  ok('只有 1 张悬停卡', d.cards === 1, '实际 ' + d.cards);
  ok('无 JS 错误', d.errs.length === 0 && d.xfErrs.length === 0, [...d.errs, ...d.xfErrs].slice(0, 3).join(' | '));

  console.log('\n=== B. 打开面板 ===');
  await ev(`document.querySelector('.xfmc-fab').click()`);
  await sleep(400);
  d = await ev(DETECT);
  ok('面板已显示', d.panelHidden === false);
  ok('打开后仍只有 1 套', d.docks === 1 && d.panels === 1 && d.cards === 1, `dock=${d.docks} panel=${d.panels} card=${d.cards}`);
  ok('种子数据行已渲染', d.rows >= 3, 'rows=' + d.rows);
  await shot('01-panel-following.png');

  console.log('\n=== C. 顶栏遮挡检测（bug：最上面那栏被遮挡无法选择） ===');
  let occ = await ev(OCCLUDE);
  let bad = occ.filter((o) => o.occluded);
  ok('6 个 tab 均无遮挡', bad.length === 0, bad.length ? bad.map((o) => `${o.label}←被${o.topTag}盖住`).join('; ') : '全部可点击');

  console.log('\n=== D. tab 切换 ===');
  const labels = d.tabs.map((t) => t.label);
  let tabOk = true;
  for (let i = 0; i < labels.length; i++) {
    await ev(`document.querySelectorAll('.xfmc-tabs button')[${i}].click()`);
    await sleep(250);
    const st = await ev(DETECT);
    const on = st.tabs.filter((t) => t.on).map((t) => t.label);
    if (on.length !== 1 || on[0] !== labels[i]) { tabOk = false; console.log('   异常:', labels[i], '→', on); }
  }
  ok('逐个点击 6 个 tab，高亮唯一正确', tabOk, labels.join('/'));

  console.log('\n=== E. 主题切换（bug：需要点击多次） ===');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[0].click()`);
  await sleep(200);
  const before = (await ev(DETECT)).dark;
  await ev(`document.querySelector('.xfmc-x[title="深浅色切换"]').click()`);
  await sleep(300);
  const after1 = (await ev(DETECT)).dark;
  ok('第 1 次点击立即翻转', before !== after1, `${before} → ${after1}`);
  await ev(`document.querySelector('.xfmc-x[title="深浅色切换"]').click()`);
  await sleep(300);
  const after2 = (await ev(DETECT)).dark;
  ok('第 2 次点击翻回', after2 === before, `${after1} → ${after2}`);
  // 模拟 X 页面 DOM 变动（MutationObserver 干扰）
  await ev(`document.body.classList.add('x-mutation-test'); document.body.style.paddingTop = '1px'; document.body.classList.remove('x-mutation-test')`);
  await sleep(800);
  const stable = (await ev(DETECT)).dark;
  ok('页面 DOM 变动后主题稳定', stable === after2);
  await shot(after2 ? '02-theme-dark.png' : '03-theme-light.png');

  console.log('\n=== F. 各页签布局截图 ===');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[1].click()`); await sleep(300); await shot('04-unfollowed.png');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[2].click()`); await sleep(300); await shot('05-followers.png');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[3].click()`); await sleep(300); await shot('06-collect.png');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[5].click()`); await sleep(300); await shot('07-settings.png');
  await ev(`document.querySelectorAll('.xfmc-tabs button')[0].click()`); await sleep(300);

  console.log('\n=== G. 行交互：勾选 + 全选 + 悬停卡 ===');
  await ev(`document.querySelector('.xfmc-row input[type=checkbox]').click()`);
  await sleep(200);
  d = await ev(DETECT);
  ok('勾选后底部显示已选', /已选 1/.test(d.footText), d.footText.slice(0, 40));
  // 悬停卡：mouseover 名字
  await ev(`(() => { const nm = document.querySelector('.xfmc-nm'); nm.dispatchEvent(new MouseEvent('mouseover', { bubbles: true })); })()`);
  await sleep(700);
  const cardShown = await ev(`(() => { const c = document.querySelector('.xfmc-hcard'); return c ? !c.hidden : false; })()`);
  ok('悬停资料卡弹出', cardShown);
  await shot('08-hover-card.png');
  await ev(`(() => { const c = document.querySelector('.xfmc-hcard'); if (c) c.hidden = true; })()`);

  console.log('\n=== H. 关闭→重开 回归（bug：多个小标的根因） ===');
  await ev(`__shimFire({ xfmc_enabled: { newValue: { xfmc_enabled: false } } })`);
  await sleep(600);
  let dOff = await ev(DETECT);
  ok('关闭后 root 移除', dOff.roots === 0, 'roots=' + dOff.roots);
  await ev(`__shimFire({ xfmc_enabled: { newValue: { xfmc_enabled: true } } })`);
  await sleep(1200);
  let dOn = await ev(DETECT);
  ok('重开后 dock/panel/card 各 1 个', dOn.roots === 1 && dOn.docks === 1 && dOn.panels === 1 && dOn.cards === 1,
    `root=${dOn.roots} dock=${dOn.docks} panel=${dOn.panels} card=${dOn.cards}`);
  await ev(`document.querySelector('.xfmc-fab').click()`);
  await sleep(400);
  occ = await ev(OCCLUDE);
  ok('重开后 tab 仍无遮挡', occ.every((o) => !o.occluded));
  // 再来一轮关→开，确认不累积
  await ev(`__shimFire({ xfmc_enabled: { newValue: { xfmc_enabled: false } } })`);
  await sleep(400);
  await ev(`__shimFire({ xfmc_enabled: { newValue: { xfmc_enabled: true } } })`);
  await sleep(1000);
  const dOn2 = await ev(DETECT);
  ok('第二轮重开仍不累积', dOn2.docks === 1 && dOn2.panels === 1 && dOn2.cards === 1,
    `dock=${dOn2.docks} panel=${dOn2.panels} card=${dOn2.cards}`);
  await shot('09-after-reopen.png');

  console.log('\n=== I. 最终错误检查 ===');
  d = await ev(DETECT);
  ok('全程无 JS 错误', d.errs.length === 0 && d.xfErrs.length === 0, [...d.errs, ...d.xfErrs].slice(0, 3).join(' | '));
  const real = consoleErrors.filter((e) => !/favicon|DevTools|autofill|third-party|Access to fetch/i.test(e));
  ok('控制台无相关错误', real.length === 0, real.slice(0, 3).join(' | '));

  const failed = results.filter((r) => !r.pass);
  console.log(`\n===== 结果：${results.length - failed.length}/${results.length} 通过 =====`);
  if (failed.length) failed.forEach((f) => console.log(' - 失败:', f.name, f.extra));
  ws.close();
  process.exit(failed.length ? 1 : 0);
})().catch((e) => {
  console.error('测试异常:', e);
  process.exit(2);
});