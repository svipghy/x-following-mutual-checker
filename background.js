// background.js — MV3 service worker（Chrome / Edge / Brave / Firefox 通用）
// 职责：
//  1. 工具栏图标开关（开 / 关），状态存 chrome.storage.local，内容脚本监听变化
//  2. 接口取关/关注失败时的 DOM 兜底：打开对方主页标签页，让内容脚本自动点按钮
//  3. 角标：显示「取关了你」人数

const ENABLED_KEY = 'xfmc_enabled';
const BADGE_KEY = 'xfmc_badge_count';

async function refreshBadge() {
  try {
    const { [ENABLED_KEY]: en } = await chrome.storage.local.get(ENABLED_KEY);
    if (!en || !en[ENABLED_KEY]) {
      await chrome.action.setBadgeText({ text: '' });
      await chrome.action.setBadgeBackgroundColor({ color: '#1D9BF0' });
      return;
    }
    const { [BADGE_KEY]: n } = await chrome.storage.local.get(BADGE_KEY);
    const count = (n && n[BADGE_KEY]) || 0;
    await chrome.action.setBadgeText({ text: count > 0 ? (count > 99 ? '99+' : String(count)) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#F4212E' });
  } catch {}
}

chrome.runtime.onInstalled.addListener(async () => {
  const { [ENABLED_KEY]: en } = await chrome.storage.local.get(ENABLED_KEY);
  if (!en || en[ENABLED_KEY] === undefined) await chrome.storage.local.set({ [ENABLED_KEY]: { [ENABLED_KEY]: false } });
  refreshBadge();
});

chrome.action.onClicked.addListener(async () => {
  const { [ENABLED_KEY]: en } = await chrome.storage.local.get(ENABLED_KEY);
  const next = !(en && en[ENABLED_KEY]);
  await chrome.storage.local.set({ [ENABLED_KEY]: { [ENABLED_KEY]: next } });
  refreshBadge();
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes[ENABLED_KEY] || changes[BADGE_KEY])) refreshBadge();
});

// ---------- DOM 兜底：在对方主页标签页里自动点「关注 / 取消关注」 ----------
// 内容脚本检测到 URL 带 ?xfmc_auto=<reqId>:<action>:<userId> 时执行，
// 结果写入 chrome.storage.local 的 xfmc_tabres_<reqId>，这里等待并回传。
const tabWaiters = new Map(); // reqId -> { resolve, timer }

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (msg && msg.type === 'domAction') {
    domAction(msg).then(sendResponse);
    return true; // 异步响应
  }
  if (msg && msg.type === 'tabResult') {
    const w = tabWaiters.get(msg.reqId);
    if (w) {
      clearTimeout(w.timer);
      tabWaiters.delete(msg.reqId);
      w.resolve(msg.result);
    }
    sendResponse({ ok: true });
    return;
  }
});

async function domAction({ action, id, screenName, origin }) {
  const reqId = 't' + Date.now() + Math.random().toString(36).slice(2, 8);
  const resKey = 'xfmc_tabres_' + reqId;
  const url = `${origin}/${screenName}?xfmc_auto=${encodeURIComponent(reqId + ':' + action + ':' + id)}`;
  try {
    await chrome.tabs.create({ url, active: false });
  } catch (e) {
    return { ok: false, error: '打开标签页失败：' + e };
  }
  const result = await new Promise((resolve) => {
    const timer = setTimeout(() => {
      tabWaiters.delete(reqId);
      chrome.storage.local.remove(resKey).catch(() => {});
      resolve({ ok: false, error: '兜底标签页超时（60 秒）' });
    }, 60000);
    tabWaiters.set(reqId, { resolve, timer });
    chrome.storage.onChanged.addListener(function h(changes, area) {
      if (area === 'local' && changes[resKey]) {
        chrome.storage.onChanged.removeListener(h);
        const v = changes[resKey].newValue;
        chrome.storage.local.remove(resKey).catch(() => {});
        resolve(v || { ok: false, error: '无结果' });
      }
    });
  });
  // 兜底标签页用完后关掉（用户手动开的不动）
  try {
    const tabs = await chrome.tabs.query({ url: url.split('?')[0] + '*' });
    for (const t of tabs) if (t.url && t.url.includes('xfmc_auto=')) chrome.tabs.remove(t.id).catch(() => {});
  } catch {}
  return result;
}

refreshBadge();