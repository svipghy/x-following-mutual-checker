// content-ui.js — 界面层：浮窗按钮 / 面板（互关管理·取关了我·粉丝回关·获客·日志·设置）/ 悬停卡片 / 导出
(() => {
  const XF = window.__XF;
  if (!XF) return;
  const { h, fmtNum, fmtFull, fmtDate, fmtDur, sleep } = XF;
  const ENG = XF.engines;

  // ================= UI 状态 =================
  const UI = {
    tab: 'following',
    fFilter: 'all', // 互关管理：all|mutual|nfb|restricted
    uKind: 'real', // 取关了我：real|odd
    fQ: '',
    fSort: 'followers',
    sel: new Set(),
    limit: 100,
    cFilter: 'all', // 获客：all|new|followed|follows_you|unavailable
    flQ: '',
    enabled: false,
    busy: false,
  };

  const R = {};
  const ref = (n, el) => (R[n] = el);

  // ================= 账号状态判定 =================
  const RESTRICTED_TYPES = ['fake_account', 'timeout', 'suspended'];
  function accountState(u) {
    if (u.interstitial && RESTRICTED_TYPES.includes(u.interstitial)) return 'restricted';
    if (u.followingCount === 0) return 'cleared';
    return 'real';
  }
  const isReal = (u) => accountState(u) === 'real';

  // ================= 根节点 =================
  const root = h('div', { id: 'xfmc-root' });
  XF.root = root;

  function buildRoot() {
    // 关键：先清空旧节点。setEnabled(false) 只把 root 移出页面，子节点（dock/panel/card）
    // 还留在 root 里；不清空的话每次重新开启都会多叠一套，出现多个浮窗、
    // 旧悬停卡盖住新面板顶栏等问题。
    root.replaceChildren();
    root.prepend(buildDock());
    root.append(ref('panel', buildPanel()), ref('card', h('div', { class: 'xfmc-hcard', hidden: true })));
    document.body.append(root);
    XF.applyTheme();
    R.themeBtn.textContent = { auto: '◐', dark: '●', light: '○' }[XF.getSettings().theme] || '◐';
    R.card.addEventListener('mouseenter', () => clearTimeout(HOVER.hideTimer));
    R.card.addEventListener('mouseleave', () => hideCard());
    bindListHover();
  }

  // 悬停事件要在面板建好之后绑（R.list 那时才存在）
  function bindListHover() {
    R.list.addEventListener('mouseover', (e) => {
      const t = e.target.closest && e.target.closest('[data-uid]');
      if (!t || t.contains(e.relatedTarget)) return;
      const uid = t.dataset.uid;
      const st = XF.getState();
      const u = (st.following && st.following[uid]) || (st.unfollowedMe && st.unfollowedMe[uid]) || (st.followers && st.followers[uid]);
      if (!u) return;
      clearTimeout(HOVER.timer);
      clearTimeout(HOVER.hideTimer);
      if (HOVER.uid === uid && !R.card.hidden) return;
      HOVER.timer = setTimeout(() => showCard(t, u), 400);
    });
    R.list.addEventListener('mouseout', (e) => {
      const t = e.target.closest && e.target.closest('[data-uid]');
      if (!t || t.contains(e.relatedTarget)) return;
      hideCard();
    });
    R.list.addEventListener('scroll', () => hideCard(true), { passive: true });
  }

  // ================= 右下角浮窗 =================
  const SVG_NS = 'http://www.w3.org/2000/svg';
  function svg(tag, attrs, ...kids) {
    const el = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs || {})) el.setAttribute(k, v);
    kids.forEach((c) => el.append(c));
    return el;
  }
  const RING_R = 25;
  const RING_C = 2 * Math.PI * RING_R;

  function buildDock() {
    const icon = svg(
      'svg',
      { class: 'xfmc-ico', viewBox: '0 0 24 24', width: '22', height: '22', 'aria-hidden': 'true' },
      svg('path', { d: 'M4 8h13m0 0-3.5-3.5M17 8l-3.5 3.5M20 16H7m0 0 3.5-3.5M7 16l3.5 3.5' })
    );
    R.ringFg = svg('circle', { class: 'xfmc-ring-fg', cx: '28', cy: '28', r: String(RING_R) });
    R.ringFg.style.strokeDasharray = RING_C;
    R.ringFg.style.strokeDashoffset = RING_C;
    const ring = svg(
      'svg',
      { class: 'xfmc-ring', viewBox: '0 0 56 56', 'aria-hidden': 'true' },
      svg('circle', { class: 'xfmc-ring-bg', cx: '28', cy: '28', r: String(RING_R) }),
      R.ringFg
    );
    R.fabPct = h('span', { class: 'xfmc-fab-pct' });
    R.fabBadge = h('span', { class: 'xfmc-fab-badge', hidden: true });
    R.fabTip = h('span', { class: 'xfmc-fab-tip' }, 'X 互关管家');
    R.fab = h('button', { class: 'xfmc-fab', 'aria-label': 'X 互关管家' }, ring, icon, R.fabPct);
    R.dock = h('div', { class: 'xfmc-dock' }, R.fabTip, R.fab, R.fabBadge);
    bindDrag();
    return R.dock;
  }

  const DOCK = { y: null };
  function placeDock(y) {
    const max = window.innerHeight - 56 - 12;
    DOCK.y = Math.max(12, Math.min(max, y == null ? window.innerHeight - 56 - 96 : y));
    R.dock.style.top = DOCK.y + 'px';
    placePanel();
  }
  function placePanel() {
    if (!R.panel || R.panel.hidden) return;
    const ph = R.panel.offsetHeight || 600;
    const dockY = DOCK.y == null ? window.innerHeight - 56 - 96 : DOCK.y;
    const top = Math.max(12, Math.min(window.innerHeight - ph - 12, dockY + 56 - ph));
    R.panel.style.top = top + 'px';
  }
  function bindDrag() {
    let start = null;
    R.fab.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      start = { y: e.clientY, top: DOCK.y, moved: false };
      R.fab.setPointerCapture(e.pointerId);
    });
    R.fab.addEventListener('pointermove', (e) => {
      if (!start) return;
      const dy = e.clientY - start.y;
      if (!start.moved && Math.abs(dy) < 5) return;
      start.moved = true;
      R.dock.classList.add('dragging');
      placeDock(start.top + dy);
    });
    R.fab.addEventListener('pointerup', () => {
      if (!start) return;
      const moved = start.moved;
      start = null;
      R.dock.classList.remove('dragging');
      if (moved) {
        try {
          chrome.storage.local.set({ xfmc_dock_y: DOCK.y / window.innerHeight });
        } catch {}
      } else togglePanel();
    });
    R.fab.addEventListener('pointercancel', () => {
      start = null;
      R.dock.classList.remove('dragging');
    });
    window.addEventListener('resize', () => placeDock(DOCK.y));
  }

  function updateBadge() {
    const st = XF.getState();
    if (!st || !R.fabBadge) return;
    const n = Object.values(st.unfollowedMe).filter((u) => !st.ignored[u.id] && isReal(u)).length;
    R.fabBadge.hidden = !n;
    R.fabBadge.textContent = n > 99 ? '99+' : String(n);
    R.fabTip.textContent = XF.task.phase ? taskNote() : n ? `${n} 个人取关了你` : 'X 互关管家';
    try {
      chrome.storage.local.set({ xfmc_badge_count: { xfmc_badge_count: n } });
    } catch {}
  }

  function setFabProgress(pct, count) {
    const busy = pct != null || count != null;
    R.dock.classList.toggle('busy', busy);
    R.dock.classList.toggle('indet', busy && pct == null);
    R.ringFg.style.strokeDashoffset = pct == null ? RING_C * 0.75 : RING_C * (1 - pct / 100);
    R.fabPct.textContent = !busy ? '' : pct != null ? pct + '%' : String(count || 0);
    updateBadge();
  }

  // ================= 面板骨架 =================
  function buildPanel() {
    const tabs = [
      ['following', '互关管理'],
      ['unfollowed', '取关了我'],
      ['followers', '粉丝·回关'],
      ['collect', '获客'],
      ['logs', '日志'],
      ['settings', '设置'],
    ];
    return ref(
      'panelEl',
      h(
        'div',
        { class: 'xfmc-panel', hidden: true },
        h(
          'div',
          { class: 'xfmc-head' },
          h(
            'div',
            null,
            h('div', { class: 'xfmc-title' }, 'X 互关管家'),
            ref('sub', h('div', { class: 'xfmc-sub' }))
          ),
          h(
            'div',
            { class: 'xfmc-head-acts' },
            ref('themeBtn', h('button', { class: 'xfmc-x', title: '深浅色切换', onclick: cycleTheme }, '◐')),
            h('button', { class: 'xfmc-x', title: '关闭', onclick: () => togglePanel(false) }, '×')
          )
        ),
        ref('tabs', h('div', { class: 'xfmc-tabs' }, tabs.map(([k, label]) => h('button', { class: k === UI.tab ? 'on' : '', dataset: { tab: k }, onclick: () => setTab(k) }, label)))),
        ref('toolbar', h('div', { class: 'xfmc-toolbar' })),
        ref('hint', h('div', { class: 'xfmc-hint', hidden: true })),
        ref('riskStrip', h('div', { class: 'xfmc-risk', hidden: true })),
        ref('progWrap', h('div', { class: 'xfmc-pwrap', hidden: true },
          h('div', { class: 'xfmc-pbar' }, ref('pfill', h('div', { class: 'xfmc-pfill' }))),
          ref('ptext', h('div', { class: 'xfmc-ptext' })),
          ref('stopTaskBtn', h('button', { class: 'xfmc-btn sm danger', hidden: true, onclick: stopCurrentTask }, '停止'))
        )),
        ref('list', h('div', { class: 'xfmc-list' })),
        ref('foot', h('div', { class: 'xfmc-foot' }))
      )
    );
  }

  function taskNote() {
    return XF.task.note || '任务进行中…';
  }

  function togglePanel(force) {
    const show = force === undefined ? R.panel.hidden : force;
    R.panel.hidden = !show;
    if (!show && R.card) hideCard(true);
    R.dock.classList.toggle('open', show);
    if (show) {
      XF.applyTheme();
      render();
      placePanel();
    }
  }

  function setTab(t) {
    UI.tab = t;
    UI.sel.clear();
    UI.limit = 100;
    for (const b of R.tabs.querySelectorAll('button')) b.classList.toggle('on', b.dataset.tab === t);
    render();
  }

  // 主题切换：按当前实际外观直接翻转，一点就变（不再经过“看起来没变化”的 auto 档）
  function cycleTheme() {
    const wasDark = root.classList.contains('xfmc-dark');
    const next = wasDark ? 'light' : 'dark';
    XF.setSetting('theme', next);
    XF.applyTheme();
    R.themeBtn.textContent = next === 'dark' ? '●' : '○';
    XF.log('info', '面板主题已切换为' + (next === 'dark' ? '深色' : '浅色'));
  }

  // ================= 主渲染 =================
  function render() {
    const st = XF.getState();
    if (!st) return;
    updateBadge();
    renderSub(st);
    renderToolbar(st);
    renderRiskStrip(st);
    renderHint(st);
    const view = { following: renderFollowing, unfollowed: renderUnfollowed, followers: renderFollowers, collect: renderCollect, logs: renderLogs, settings: renderSettings }[UI.tab];
    view(st);
    renderFoot(st);
    renderProgress();
  }

  function renderSub(st) {
    const handle = XF.getMyHandle();
    const parts = [];
    if (handle) parts.push('@' + handle);
    if (st.lastScanAt) parts.push(`上次扫描关注 ${fmtDate(st.lastScanAt)}`);
    else parts.push('还没扫描过');
    R.sub.textContent = parts.join(' · ');
  }

  // ---- 工具条（每个 tab 不同） ----
  function renderToolbar(st) {
    const set = XF.getSettings();
    const T = R.toolbar;
    T.replaceChildren();
    if (UI.tab === 'following') {
      const filters = [
        ['all', '全部'],
        ['mutual', '互关'],
        ['nfb', '未回关'],
        ['restricted', '账号异常'],
      ];
      T.append(
        ...filters.map(([k, label]) =>
          h('button', { class: 'xfmc-chip' + (UI.fFilter === k ? ' on' : ''), onclick: () => { UI.fFilter = k; UI.sel.clear(); UI.limit = 100; render(); } }, label)
        ),
        h('label', { class: 'xfmc-chk' },
          h('input', { type: 'checkbox', checked: set.onlyBlue, onchange: (e) => XF.setSetting('onlyBlue', e.target.checked).then(render) }),
          ' 仅蓝V'),
        h('input', { class: 'xfmc-q', placeholder: '搜索名称 / 用户名', value: UI.fQ, oninput: (e) => { UI.fQ = e.target.value.trim().toLowerCase(); UI.limit = 100; renderList(); } }),
        h('select', { class: 'xfmc-sel', onchange: (e) => { UI.fSort = e.target.value; renderList(); } },
          ...[['followers', '按粉丝数'], ['followingCount', '按关注数'], ['name', '按名称'], ['scan', '按扫描时间']].map(([v, l]) => h('option', { value: v, selected: UI.fSort === v }, l))),
        h('button', { class: 'xfmc-btn pri', onclick: () => ENG.scanFollowing(), disabled: !!XF.task.phase }, '扫描关注'),
        h('button', { class: 'xfmc-btn', onclick: () => ENG.scanFollowers(), disabled: !!XF.task.phase }, '扫描粉丝')
      );
    } else if (UI.tab === 'unfollowed') {
      T.append(
        h('button', { class: 'xfmc-chip' + (UI.uKind === 'real' ? ' on' : ''), onclick: () => { UI.uKind = 'real'; UI.sel.clear(); render(); } }, '真的取关'),
        h('button', { class: 'xfmc-chip' + (UI.uKind === 'odd' ? ' on' : ''), title: '账号被 X 限制，或对方清空了关注，不是主动取关', onclick: () => { UI.uKind = 'odd'; UI.sel.clear(); render(); } }, '账号异常'),
        h('label', { class: 'xfmc-chk' },
          h('input', { type: 'checkbox', checked: set.onlyBlue, onchange: (e) => XF.setSetting('onlyBlue', e.target.checked).then(render) }),
          ' 仅蓝V'),
        h('input', { class: 'xfmc-q', placeholder: '搜索名称 / 用户名', oninput: (e) => { UI.fQ = e.target.value.trim().toLowerCase(); UI.limit = 100; renderList(); } }),
        h('button', { class: 'xfmc-btn pri', onclick: () => ENG.scanFollowing(), disabled: !!XF.task.phase }, '重新扫描')
      );
    } else if (UI.tab === 'followers') {
      T.append(
        h('label', { class: 'xfmc-chk' },
          h('input', { type: 'checkbox', checked: set.onlyBlue, onchange: (e) => XF.setSetting('onlyBlue', e.target.checked).then(render) }),
          ' 仅蓝V'),
        h('input', { class: 'xfmc-q', placeholder: '搜索名称 / 用户名', oninput: (e) => { UI.flQ = e.target.value.trim().toLowerCase(); UI.limit = 100; renderList(); } }),
        h('button', { class: 'xfmc-btn pri', onclick: () => ENG.scanFollowers(), disabled: !!XF.task.phase }, '扫描粉丝')
      );
    } else if (UI.tab === 'collect') {
      renderCollectToolbar(T, st);
    } else if (UI.tab === 'logs') {
      T.append(
        h('button', { class: 'xfmc-btn', onclick: () => { const st2 = XF.getState(); st2.logs = []; XF.saveState(); renderLogs(st2); } }, '清空日志'),
        h('button', { class: 'xfmc-btn', onclick: exportLogs }, '导出日志')
      );
    }
  }

  function renderCollectToolbar(T, st) {
    const set = XF.getSettings();
    const col = ENG.collection;
    T.append(
      h('button', { class: 'xfmc-btn pri', onclick: () => ENG.startCollection(), disabled: col.running || !!XF.task.phase }, col.running ? '采集中…' : '开始采集'),
      h('button', { class: 'xfmc-btn danger', onclick: () => ENG.stopCollection(), hidden: !col.running }, '停止采集'),
      h('span', { class: 'xfmc-stat' }, `候选 ${XF.engines.candidateCounts().total}（待关注 ${XF.engines.candidateCounts().new}）· 已采集 ${col.stats.posts} 人/轮`),
      h('button', { class: 'xfmc-btn', onclick: () => runFollowSelectedCandidates(), disabled: ENG.autoFollow.running }, '批量关注选中'),
      h('button', { class: set.autoFollowEnabled ? 'xfmc-btn danger' : 'xfmc-btn pri', onclick: () => toggleAutoFollow(), disabled: !!XF.task.phase && !ENG.autoFollow.running }, set.autoFollowEnabled ? '停止自动关注' : '自动关注'),
      h('button', { class: 'xfmc-btn', onclick: async () => { const n = await ENG.checkFollowBacks(); if (!n) XF.log('info', '没有到期的回关检查'); }, disabled: !!XF.task.phase }, '回关检查')
    );
    // 关键词管理行
    const kwRow = h('div', { class: 'xfmc-kwrow' });
    kwRow.append(
      ...st.keywords.map((kw, i) =>
        h('span', { class: 'xfmc-kw', ondblclick: () => { location.href = '/search?q=' + encodeURIComponent(kw + ' filter:blue_verified') + '&f=live'; } },
          kw,
          h('b', { title: '删除', onclick: () => { st.keywords.splice(i, 1); XF.saveState().then(render); } }, '×'))
      ),
      h('input', {
        class: 'xfmc-kwinput', placeholder: '添加关键词，回车',
        onkeydown: (e) => {
          if (e.key === 'Enter' && e.target.value.trim()) {
            st.keywords.push(e.target.value.trim());
            e.target.value = '';
            XF.saveState().then(render);
          }
        },
      })
    );
    T.append(kwRow);
  }

  function toggleAutoFollow() {
    const set = XF.getSettings();
    if (set.autoFollowEnabled || ENG.autoFollow.running) {
      XF.setSetting('autoFollowEnabled', false);
      ENG.stopAutoFollow();
    } else {
      XF.setSetting('autoFollowEnabled', true);
      ENG.startAutoFollow();
    }
    render();
  }

  // ---- 风控状态条 ----
  function renderRiskStrip(st) {
    const rs = XF.RISK.status();
    const qf = rs.quotaFollow;
    const qu = rs.quotaUnfollow;
    const parts = [
      `今日关注 ${qf.used}/${qf.cap}`,
      `今日取关 ${qu.used}/${qu.cap}`,
      `本会话 关注${rs.sessionFollows}/取关${rs.sessionUnfollows}`,
    ];
    if (rs.hardBlockUntil > Date.now()) parts.push(`⛔ 硬限制休眠至 ${fmtDate(rs.hardBlockUntil)}`);
    else if (rs.breakUntil > Date.now()) parts.push(`☕ 休息中，${Math.ceil((rs.breakUntil - Date.now()) / 60e3)} 分钟后继续`);
    else if (!XF.RISK.activeHourOk()) parts.push(`🕐 非活跃时段（${XF.getSettings().activeHoursStart}:00 起）`);
    const el = R.riskStrip;
    el.hidden = false;
    el.textContent = parts.join(' · ');
    el.classList.toggle('warn', rs.hardBlockUntil > Date.now() || rs.breakUntil > Date.now());
  }

  // ---- 提示 ----
  function renderHint(st) {
    let hint = '';
    if (UI.tab === 'following') {
      if (!st.lastScanAt) hint = '首次使用：点「扫描关注」读一遍关注列表。以后每次扫描都会和上次的互关基线对比，找出「取关了你」的账号。';
      else if (st.scanIncomplete) hint = '⚠ 上次扫描没读到底（中途停止或接口限制），基线未更新，建议重新完整扫描一次。';
    } else if (UI.tab === 'unfollowed') {
      if (!st.lastScanAt) hint = '先扫描一次关注列表。第一次扫描会记录互关基线，以后扫描才能列出「曾经互关、后来取关了你」的账号。';
      else if (UI.uKind === 'odd') hint = '这些账号曾经和你互关，现在不再关注你，但不是主动取关：「账号受限」是被 X 限制（主页显示「此账号暂时受限」），「关注数为 0」是对方清空了关注。账号恢复后可能重新关注你，一般不用急着取关。';
    } else if (UI.tab === 'followers') {
      if (!st.lastFollowersScanAt) hint = '点「扫描粉丝」读取你的粉丝列表，找出「关注了你、但你没回关」的账号（回关候选）。';
    } else if (UI.tab === 'collect') {
      hint = '采集流程：按关键词搜索蓝V帖子 → 收集发帖人和 @ 提及 → 加入候选池 → 批量/自动关注（带风控节奏）。关键词双击可跳搜索页。自动关注默认间隔 60~150 秒、每天限量，别调小。';
    }
    R.hint.textContent = hint;
    R.hint.hidden = !hint;
  }

  // ================= 列表数据 =================
  function followingList(st) {
    const set = XF.getSettings();
    let list = Object.values(st.following || {});
    if (set.onlyBlue) list = list.filter((u) => u.blue);
    if (UI.fFilter === 'mutual') list = list.filter((u) => u.followedBy === true);
    else if (UI.fFilter === 'nfb') list = list.filter((u) => u.followedBy === false);
    else if (UI.fFilter === 'restricted') list = list.filter((u) => !isReal(u));
    if (UI.fQ) list = list.filter((u) => (u.name || '').toLowerCase().includes(UI.fQ) || (u.screen_name || '').toLowerCase().includes(UI.fQ));
    const sorters = {
      followers: (a, b) => (b.followers || 0) - (a.followers || 0),
      followingCount: (a, b) => (b.followingCount || 0) - (a.followingCount || 0),
      name: (a, b) => (a.name || a.screen_name).localeCompare(b.name || b.screen_name),
      scan: (a, b) => (st.followLog[b.id]?.at || 0) - (st.followLog[a.id]?.at || 0),
    };
    return list.sort(sorters[UI.fSort] || sorters.followers);
  }

  function unfollowedList(st) {
    const set = XF.getSettings();
    let list = Object.values(st.unfollowedMe || {});
    if (set.onlyBlue) list = list.filter((u) => u.blue);
    if (UI.uKind === 'real') list = list.filter(isReal);
    else list = list.filter((u) => !isReal(u));
    if (UI.fQ) list = list.filter((u) => (u.name || '').toLowerCase().includes(UI.fQ) || (u.screen_name || '').toLowerCase().includes(UI.fQ));
    return list.sort((a, b) => (b.detectedAt || 0) - (a.detectedAt || 0));
  }

  function followersList(st) {
    const set = XF.getSettings();
    let list = Object.values(st.followers || {}).filter((u) => !st.following[u.id]); // 关注了我、我没回关
    if (set.onlyBlue) list = list.filter((u) => u.blue);
    if (UI.flQ) list = list.filter((u) => (u.name || '').toLowerCase().includes(UI.flQ) || (u.screen_name || '').toLowerCase().includes(UI.flQ));
    return list.sort((a, b) => (b.followers || 0) - (a.followers || 0));
  }

  function currentList(st) {
    return { following: followingList, unfollowed: unfollowedList, followers: followersList, collect: (s) => ENG.candidatesSorted().filter((c) => UI.cFilter === 'all' || c.status === UI.cFilter) }[UI.tab](st);
  }

  // ================= 列表渲染 =================
  function renderFollowing(st) { renderUserList(st, followingList(st), 'following'); }
  function renderUnfollowed(st) { renderUserList(st, unfollowedList(st), 'unfollowed'); }
  function renderFollowers(st) { renderUserList(st, followersList(st), 'followers'); }

  function renderUserList(st, list, ctx) {
    UI.list = list;
    const ids = new Set(list.map((u) => u.id));
    for (const id of [...UI.sel]) if (!ids.has(id)) UI.sel.delete(id);
    const shown = list.slice(0, UI.limit);
    const kids = shown.length ? shown.map((u) => userRow(st, u, ctx)) : [h('div', { class: 'xfmc-empty' }, st.lastScanAt || ctx !== 'following' ? '没有符合条件的账号' : '点「扫描关注」开始')];
    if (list.length > shown.length)
      kids.push(h('button', { class: 'xfmc-more', onclick: () => { UI.limit += 100; render(); } }, `显示更多（还有 ${list.length - shown.length} 个）`));
    const top = R.list.scrollTop;
    R.list.replaceChildren(...kids);
    R.list.scrollTop = top;
  }

  function badgeFor(u) {
    if (!u.blue) return null;
    const gold = u.verifiedType === 'Business' || u.verifiedType === 'business_verified';
    return h('span', { class: 'xfmc-badge' + (gold ? ' gold' : ''), title: gold ? '组织认证' : '蓝V 认证' }, '✓');
  }

  function stateTag(u) {
    const s = accountState(u);
    if (s === 'restricted') return h('span', { class: 'xfmc-tag warn', title: 'X 已限制该账号（主页显示「此账号暂时受限」）' }, '账号受限');
    if (s === 'cleared') return h('span', { class: 'xfmc-tag', title: '对方现在不关注任何人' }, '关注数 0');
    return null;
  }

  function userRow(st, u, ctx) {
    const followLog = st.followLog[u.id];
    const sug = (st.unfollowSuggestions || {})[u.id];
    const meta = [];
    meta.push(u.followers != null ? fmtNum(u.followers) + ' 粉丝' : '粉丝数未知');
    if (ctx === 'unfollowed' && u.detectedAt) meta.push('发现于 ' + fmtDate(u.detectedAt));
    if (followLog && followLog.status === 'followed') meta.push('工具关注于 ' + fmtDate(followLog.at));
    if (sug) meta.push(`⚠ ${sug.days} 天未回关`);
    const status = UI.rowStatus && UI.rowStatus[u.id];
    return h(
      'div',
      { class: 'xfmc-row' },
      h('input', { type: 'checkbox', checked: UI.sel.has(u.id), onchange: (e) => { e.target.checked ? UI.sel.add(u.id) : UI.sel.delete(u.id); renderFoot(st); } }),
      h('img', { class: 'xfmc-av', 'data-uid': u.id, src: u.avatar || '', loading: 'lazy', decoding: 'async', alt: '' }),
      h(
        'div',
        { class: 'xfmc-info' },
        h('div', { class: 'xfmc-name' },
          h('span', { class: 'xfmc-nm', 'data-uid': u.id }, u.name || u.screen_name),
          badgeFor(u),
          stateTag(u),
          u.followedBy === true && ctx === 'following' ? h('span', { class: 'xfmc-tag ok' }, '互关') : null,
          sug ? h('span', { class: 'xfmc-tag warn' }, '未回关') : null),
        h('a', { class: 'xfmc-handle', 'data-uid': u.id, href: '/' + u.screen_name, target: '_blank', rel: 'noopener' }, '@' + u.screen_name),
        h('div', { class: 'xfmc-meta' }, meta.join(' · '), status ? h('span', { class: 'xfmc-rs' + (status.err ? ' err' : '') }, ' · ' + status.text) : null)
      ),
      h(
        'div',
        { class: 'xfmc-acts' },
        ctx === 'followers'
          ? h('button', { class: 'xfmc-btn sm pri', disabled: UI.busy, onclick: () => followBackOne(u) }, '回关')
          : h('button', { class: 'xfmc-btn sm danger', disabled: UI.busy, onclick: () => unfollowOne(u) }, '取关'),
        h('button', { class: 'xfmc-btn sm', title: '加入忽略名单，批量操作跳过', onclick: () => ignoreUser(u) }, '忽略')
      )
    );
  }

  function renderCollect(st) {
    UI.list = ENG.candidatesSorted().filter((c) => UI.cFilter === 'all' || c.status === UI.cFilter);
    const list = UI.list;
    const shown = list.slice(0, UI.limit);
    const STATUS_TXT = { new: '待关注', following: '关注中', followed: '已关注', follows_you: '对方关注了你', unavailable: '账号不可用', skipped: '已跳过' };
    const kids = shown.length
      ? shown.map((c) =>
          h('div', { class: 'xfmc-row' },
            h('input', { type: 'checkbox', checked: UI.sel.has(c.id), onchange: (e) => { e.target.checked ? UI.sel.add(c.id) : UI.sel.delete(c.id); renderFoot(st); } }),
            h('img', { class: 'xfmc-av', src: c.avatar || '', loading: 'lazy', alt: '' }),
            h('div', { class: 'xfmc-info' },
              h('div', { class: 'xfmc-name' },
                h('span', { class: 'xfmc-nm' }, c.name || c.screen_name),
                c.blue ? badgeFor({ blue: true }) : null,
                h('span', { class: 'xfmc-tag' + (c.status === 'followed' ? ' ok' : c.status === 'new' ? '' : ' warn') }, STATUS_TXT[c.status] || c.status),
                c.note ? h('span', { class: 'xfmc-tag', title: c.note }, c.note.slice(0, 12)) : null),
              h('a', { class: 'xfmc-handle', href: '/' + c.screen_name, target: '_blank', rel: 'noopener' }, '@' + c.screen_name),
              h('div', { class: 'xfmc-meta' }, `${c.followers != null ? fmtNum(c.followers) + ' 粉丝' : '粉丝数未知'} · 来源 ${c.source} · ${fmtDate(c.queuedAt)}`)),
            h('div', { class: 'xfmc-acts' },
              c.status === 'new' || c.status === 'skipped'
                ? h('button', { class: 'xfmc-btn sm pri', disabled: UI.busy, onclick: () => followOne(c) }, '关注')
                : null,
              h('button', { class: 'xfmc-btn sm', title: '加入忽略名单', onclick: () => ignoreUser(c) }, '忽略'),
              h('button', { class: 'xfmc-btn sm', title: '从候选池删除', onclick: () => { delete st.candidates[c.id]; XF.saveState().then(render); } }, '删除'))
        )
      )
      : [h('div', { class: 'xfmc-empty' }, '候选池是空的：点「开始采集」按关键词收集蓝V用户')];
    if (list.length > shown.length)
      kids.push(h('button', { class: 'xfmc-more', onclick: () => { UI.limit += 100; render(); } }, `显示更多（还有 ${list.length - shown.length} 个）`));
    R.list.replaceChildren(...kids);
  }

  function renderLogs(st) {
    const logs = st.logs || [];
    R.list.replaceChildren(
      ...logs.slice().reverse().map((e) =>
        h('div', { class: 'xfmc-logline xfmc-log-' + e.level }, `[${fmtDate(e.t).slice(5)}] ${e.msg}`)
      )
    );
    if (!logs.length) R.list.replaceChildren(h('div', { class: 'xfmc-empty' }, '还没有日志'));
  }

  // ================= 设置页 =================
  function renderSettings(st) {
    const set = XF.getSettings();
    UI.list = [];
    const num = (label, key, opts = {}) =>
      h('label', { class: 'xfmc-setrow' },
        h('span', { class: 'xfmc-setlabel', title: opts.title || '' }, label),
        h('input', { type: 'number', class: 'xfmc-setinput', value: set[key], min: opts.min ?? 0, max: opts.max ?? 99999, step: opts.step ?? 1,
          onchange: async (e) => { const v = Number(e.target.value); if (!isNaN(v)) { await XF.setSetting(key, v); XF.log('info', `设置已更新：${label} = ${v}`); render(); } } }));
    const chk = (label, key, title) =>
      h('label', { class: 'xfmc-setrow', title: title || '' },
        h('span', { class: 'xfmc-setlabel' }, label),
        h('input', { type: 'checkbox', checked: !!set[key], onchange: async (e) => { await XF.setSetting(key, e.target.checked); render(); } }));
    const group = (title, ...rows) => h('div', { class: 'xfmc-setgroup' }, h('div', { class: 'xfmc-settitle' }, title), ...rows);

    R.list.replaceChildren(
      group('批量取关（风控参数，别调太小）',
        num('间隔下限（秒）', 'unfollowDelayMin', { min: 2 }),
        num('间隔上限（秒）', 'unfollowDelayMax', { min: 2 }),
        num('每日取关上限', 'unfollowDailyCap', { min: 1, title: '达到自动停，跨天重置。经验值 50~100/天' }),
        num('单次会话上限', 'unfollowSessionMax', { min: 1 }),
        num('会话休息（分钟）下限', 'unfollowBreakMin'),
        num('会话休息（分钟）上限', 'unfollowBreakMax')),
      group('关注 / 涨粉（风控参数，别调太小）',
        num('自动关注间隔下限（秒）', 'followDelayMin', { min: 30, title: '实测 60~180 秒较稳' }),
        num('自动关注间隔上限（秒）', 'followDelayMax', { min: 30 }),
        num('每日关注上限', 'followDailyCap', { min: 1 }),
        num('单次会话上限', 'followSessionMax', { min: 1 }),
        num('会话休息（分钟）下限', 'followBreakMin'),
        num('会话休息（分钟）上限', 'followBreakMax'),
        num('回关观察期（天）', 'followBackCheckDays', { min: 1, max: 30, title: '关注 N 天后未回关 → 列入取关建议。≥3 天可避开 follow churn 检测' }),
        chk('新号预热（前 3 天限量 20/天）', 'warmupMode'),
        chk('小账号降额（关注数 <200 上限打 5 折）', 'smallAccountScale'),
        chk('对方已关注你时自动回关', 'allowFollowBack'),
        num('活跃时段开始（点）', 'activeHoursStart', { min: 0, max: 23 }),
        num('活跃时段结束（点）', 'activeHoursEnd', { min: 1, max: 24 })),
      group('风控保护',
        num('微长休概率（0~1）', 'microBreakChance', { min: 0, max: 1, step: 0.01, title: '每次操作后小概率追加 2~5 分钟随机休息' }),
        num('连续失败休眠（分钟）', 'consecutiveFailSleepMin', { min: 1 }),
        num('硬限制休眠（分钟）', 'hardBlockSleepMin', { min: 1 })),
      group('采集（获客）',
        num('关键词轮换（秒）下限', 'searchRotateMin'),
        num('关键词轮换（秒）上限', 'searchRotateMax'),
        num('每关键词停留扫描（秒）', 'scanIntervalSec'),
        chk('采集帖子 @ 提及的用户', 'collectMentions'),
        chk('采集互关对象的蓝V粉丝', 'collectVerifiedFollowers'),
        num('每轮采集几个互关对象的粉丝', 'vfUsersToScan', { min: 1, max: 20 })),
      group('数据',
        h('div', { class: 'xfmc-setrow' },
          h('span', { class: 'xfmc-setlabel' }, '导出全部数据（JSON）'),
          h('button', { class: 'xfmc-btn sm', onclick: exportJson }, '导出')),
        h('div', { class: 'xfmc-setrow' },
          h('span', { class: 'xfmc-setlabel' }, '导入数据（覆盖当前账号）'),
          h('input', { type: 'file', accept: '.json', onchange: importJson })),
        h('div', { class: 'xfmc-setrow' },
          h('span', { class: 'xfmc-setlabel' }, '恢复默认设置'),
          h('button', { class: 'xfmc-btn sm', onclick: async () => { await XF.resetSettings(); XF.log('info', '设置已恢复默认'); render(); } }, '恢复')),
        h('div', { class: 'xfmc-setrow' },
          h('span', { class: 'xfmc-setlabel' }, '清空当前账号的全部本地数据'),
          h('button', { class: 'xfmc-btn sm danger', onclick: clearData }, '清空'))),
      h('div', { class: 'xfmc-setnote' }, '所有数据只存在本机 chrome.storage.local，按 X 账号分开存放，不上传任何服务器。插件只在 x.com / twitter.com 运行。')
    );
  }

  // ================= 底部操作栏 =================
  function renderFoot(st) {
    const F = R.foot;
    F.replaceChildren();
    if (UI.tab === 'logs' || UI.tab === 'settings') return;
    const list = UI.list || [];
    const n = list.length;
    F.append(
      h('label', { class: 'xfmc-chk' },
        h('input', { type: 'checkbox', checked: n > 0 && UI.sel.size === n, onchange: (e) => { UI.sel.clear(); if (e.target.checked) list.forEach((u) => UI.sel.add(u.id)); render(); } }),
        ' 全选'),
      h('span', { class: 'xfmc-seln' }, UI.sel.size ? `已选 ${UI.sel.size}` : ''),
      h('div', { class: 'xfmc-sp' }),
      h('button', { class: 'xfmc-btn', onclick: exportCsv }, '导出CSV')
    );
    if (UI.tab === 'following') {
      F.append(h('button', { class: 'xfmc-btn danger', onclick: () => bulkUnfollow('selected'), disabled: UI.busy }, '批量取关选中'));
      F.append(h('button', { class: 'xfmc-btn danger', onclick: () => bulkUnfollow('allNfb'), disabled: UI.busy || ENG.scanBusy }, '一键取关全部未回关'));
    } else if (UI.tab === 'unfollowed') {
      F.append(h('button', { class: 'xfmc-btn danger', onclick: () => bulkUnfollow('selected'), disabled: UI.busy }, '批量取关选中'));
    } else if (UI.tab === 'followers') {
      F.append(h('button', { class: 'xfmc-btn pri', onclick: () => bulkFollowBack(), disabled: UI.busy }, '批量回关选中'));
    } else if (UI.tab === 'collect') {
      F.append(
        h('select', { class: 'xfmc-sel', onchange: (e) => { UI.cFilter = e.target.value; UI.limit = 100; render(); } },
          ...[['all', '全部'], ['new', '待关注'], ['followed', '已关注'], ['follows_you', '对方关注了你'], ['unavailable', '不可用']].map(([v, l]) => h('option', { value: v, selected: UI.cFilter === v }, l))),
        h('button', { class: 'xfmc-btn pri', onclick: () => runFollowSelectedCandidates(), disabled: UI.busy || ENG.autoFollow.running }, '批量关注选中')
      );
    }
  }

  // ================= 进度 =================
  XF.onProgress = () => {
    renderProgress();
    renderRiskStrip(XF.getState());
    updateBadge();
  };

  function renderProgress() {
    const t = XF.task;
    const active = !!t.phase;
    R.progWrap.hidden = !active;
    if (!active) {
      setFabProgress(null, null);
      R.stopTaskBtn.hidden = true;
      return;
    }
    const elapsed = Date.now() - t.t0;
    const pct = t.total ? Math.min(99, Math.floor((t.count / t.total) * 100)) : 0;
    R.pfill.style.width = t.total ? pct + '%' : '';
    R.pbar_indet = R.pfill.parentElement.classList.toggle('indet', !t.total);
    let txt = t.total ? `已处理 ${t.count} / ${t.total}（${pct}%）` : `已处理 ${t.count}`;
    txt += ` · 用时 ${fmtDur(elapsed)}`;
    if (t.total && t.count > 5 && t.count < t.total) txt += ` · 预计还要 ${fmtDur((elapsed / t.count) * (t.total - t.count))}`;
    if (t.note) txt += ` · ${t.note}`;
    R.ptext.textContent = txt;
    setFabProgress(t.total ? pct : null, t.count);
    const stoppable = ['following', 'followers', 'collect', 'follow', 'auto', 'unfollow'].includes(t.phase);
    R.stopTaskBtn.hidden = !stoppable;
    R.stopTaskBtn.textContent = t.phase === 'unfollow' ? '停止取关' : t.phase === 'follow' || t.phase === 'auto' ? '停止关注' : '停止';
  }

  function stopCurrentTask() {
    const p = XF.task.phase;
    if (p === 'following' || p === 'followers') ENG.stopScan();
    else if (p === 'collect') ENG.stopCollection();
    else if (p === 'follow' || p === 'auto') ENG.stopFollow();
    else if (p === 'unfollow') ENG.stopUnfollow();
    R.stopTaskBtn.disabled = true;
    setTimeout(() => (R.stopTaskBtn.disabled = false), 1500);
  }

  // ================= 动作 =================
  async function unfollowOne(u) {
    if (!confirm(`确定取关 @${u.screen_name}？`)) return;
    UI.busy = true;
    UI.rowStatus = UI.rowStatus || {};
    UI.rowStatus[u.id] = { text: '取关中…' };
    render();
    const r = await ENG.unfollowSingle(u);
    delete UI.rowStatus[u.id];
    UI.busy = false;
    if (!r.ok) XF.log('err', `取关 @${u.screen_name} 失败：${r.error}`);
    render();
  }

  function bulkUnfollow(mode) {
    if (UI.busy) return;
    let list;
    if (mode === 'allNfb') {
      const st = XF.getState();
      list = Object.values(st.following || {}).filter((u) => u.followedBy === false && !st.ignored[u.id] && isReal(u));
      if (!list.length) return XF.log('warn', '没有可取关的未回关账号');
    } else {
      list = (UI.list || []).filter((u) => UI.sel.has(u.id));
      if (!list.length) return XF.log('warn', '先勾选要取关的账号');
    }
    const q = XF.quotaFor('unfollow');
    const willRun = Math.min(list.length, q.left);
    const est = (willRun * ((XF.getSettings().unfollowDelayMin + XF.getSettings().unfollowDelayMax) / 2)) / 1000;
    if (!confirm(
      `确定取关 ${list.length} 个账号？\n` +
      `今日配额剩余 ${q.left}（上限 ${q.cap}），本次最多执行 ${willRun} 个。\n` +
      `每个间隔 ${XF.getSettings().unfollowDelayMin / 1000}~${XF.getSettings().unfollowDelayMax / 1000} 秒（随机），预计 ${fmtDur(est * 1000)}。\n` +
      `24 小时内关注过 / 回关观察期内的账号会自动跳过（防风控）。\n过程中可随时停止。`
    )) return;
    UI.busy = true;
    ENG.runUnfollowQueue(list.slice(0, willRun));
  }

  XF.onUnfollowQueueDone = () => {
    UI.busy = false;
    render();
  };
  XF.onUnfollowDone = (u, r) => {
    UI.rowStatus = UI.rowStatus || {};
    UI.rowStatus[u.id] = r.ok ? { text: '已取关' } : { text: '失败：' + (r.error || ''), err: true };
    renderList();
  };

  async function followBackOne(u) {
    UI.busy = true;
    render();
    const r = await ENG.followBackSingle(u);
    UI.busy = false;
    if (!r.ok) XF.log('err', `回关 @${u.screen_name} 失败：${r.error}`);
    render();
  }

  function bulkFollowBack() {
    if (UI.busy) return;
    const list = (UI.list || []).filter((u) => UI.sel.has(u.id));
    if (!list.length) return XF.log('warn', '先勾选要回关的账号');
    const q = XF.quotaFor('follow');
    if (!confirm(`确定回关选中的 ${Math.min(list.length, q.left)} 个账号？\n今日关注配额剩余 ${q.left}，间隔 ${XF.getSettings().followDelayMin / 1000}~${XF.getSettings().followDelayMax / 1000} 秒（随机）。`)) return;
    UI.busy = true;
    ENG.runFollowQueue(list.slice(0, q.left));
  }

  async function followOne(c) {
    UI.busy = true;
    render();
    const gates = XF.RISK.checkGates('follow');
    if (!gates.ok && !gates.waitUntil) {
      XF.log('warn', gates.reason);
      UI.busy = false;
      render();
      return;
    }
    await ENG.runFollowQueue([c]);
    UI.busy = false;
    render();
  }

  function runFollowSelectedCandidates() {
    if (UI.busy || ENG.autoFollow.running) return;
    const st = XF.getState();
    const list = Object.values(st.candidates || {}).filter((c) => UI.sel.has(c.id) && (c.status === 'new' || c.status === 'skipped'));
    if (!list.length) return XF.log('warn', '先勾选要关注的候选（待关注状态）');
    const q = XF.quotaFor('follow');
    if (!confirm(`确定关注选中的 ${Math.min(list.length, q.left)} 个账号？\n今日关注配额剩余 ${q.left}，间隔 ${XF.getSettings().followDelayMin / 1000}~${XF.getSettings().followDelayMax / 1000} 秒（随机），受会话/时段保护。`)) return;
    UI.busy = true;
    ENG.runFollowQueue(list.slice(0, q.left));
  }

  async function ignoreUser(u) {
    const st = XF.getState();
    st.ignored[u.id] = 1;
    UI.sel.delete(u.id);
    if (st.candidates && st.candidates[u.id]) delete st.candidates[u.id];
    await XF.saveState();
    XF.log('info', `已忽略 @${u.screen_name}（批量操作不再处理）`);
    render();
  }

  // ================= 悬停卡片 =================
  const HOVER = { timer: 0, hideTimer: 0, uid: null, anchor: null };
  const KNOWN = new Map();
  const PROFILE = new Map();
  let profileSaveTimer = 0;

  const bigAvatar = (url) => (url || '').replace(/_(normal|bigger|mini)\.(\w+)$/, '_200x200.$2');

  function knownLine(k) {
    const names = k.users.map((x) => x.name || '@' + x.screen_name);
    if (!k.total) return '没有你关注的人关注此账号';
    if (k.total === 1) return `${names[0]} 关注了此账号`;
    if (k.total === 2) return `${names[0]} 和 ${names[1]} 关注了此账号`;
    if (k.total === 3 && names.length === 3) return `${names[0]}、${names[1]} 和 ${names[2]} 关注了此账号`;
    return `${names.slice(0, 2).join('、')} 和你关注的另外 ${fmtFull(k.total - Math.min(2, names.length))} 人关注了此账号`;
  }
  function fillKnown(box, k) {
    if (!k || !k.ok) return box.remove();
    box.replaceChildren(
      ...(k.users.length ? [h('span', { class: 'xfmc-hc-kav' }, k.users.map((x) => h('img', { src: x.avatar || '', alt: '' })))] : []),
      h('span', { class: 'xfmc-hc-ktxt' }, knownLine(k))
    );
    box.classList.remove('loading');
  }
  function loadKnown(u, box) {
    const hit = KNOWN.get(u.id);
    if (hit && !(hit instanceof Promise)) return fillKnown(box, hit);
    const p = hit || XF.callPage('knownFollowers', { id: u.id });
    KNOWN.set(u.id, p);
    p.then((k) => {
      KNOWN.set(u.id, k.ok ? k : undefined);
      if (box.isConnected) fillKnown(box, k);
    });
  }
  function loadProfile(u) {
    if (u.bio !== undefined || PROFILE.has(u.id)) return;
    if (!u.screen_name) return;
    const p = XF.callPage('userProfile', { screenName: u.screen_name });
    PROFILE.set(u.id, p);
    p.then((r) => {
      if (!r.ok) return;
      const f = r.user;
      const st = XF.getState();
      for (const x of [st.unfollowedMe[u.id], ...(st.followers ? Object.values(st.followers).filter((y) => y.id === u.id) : []), ...(st.following[u.id] ? [st.following[u.id]] : [])])
        if (x) {
          x.bio = f.bio || '';
          if (f.followers != null) x.followers = f.followers;
          if (f.followingCount != null) x.followingCount = f.followingCount;
          if (f.avatar) x.avatar = f.avatar;
        }
      clearTimeout(profileSaveTimer);
      profileSaveTimer = setTimeout(() => XF.saveState(), 2000);
      if (HOVER.uid === u.id && !R.card.hidden && HOVER.anchor && HOVER.anchor.isConnected) showCard(HOVER.anchor, u);
    });
  }

  function cardFor(u) {
    const url = '/' + u.screen_name;
    const st = accountState(u);
    const known = h('div', { class: 'xfmc-hc-known loading' });
    loadKnown(u, known);
    const isFollowed = st.following && st.following[u.id];
    return [
      h('div', { class: 'xfmc-hc-top' },
        h('a', { href: url, target: '_blank', rel: 'noopener' }, h('img', { class: 'xfmc-hc-av', src: bigAvatar(u.avatar), alt: '' })),
        isFollowed
          ? h('button', { class: 'xfmc-hc-follow', disabled: UI.busy, onclick: () => { hideCard(true); unfollowOne(u); } },
              h('span', { class: 'on' }, '正在关注'), h('span', { class: 'off' }, '取消关注'))
          : h('button', { class: 'xfmc-hc-follow notfollow', disabled: UI.busy, onclick: () => { hideCard(true); ENG.followBackSingle(u).then(() => render()); } },
              h('span', { class: 'on' }, '关注')),
      ),
      h('div', { class: 'xfmc-hc-name' },
        h('a', { href: url, target: '_blank', rel: 'noopener' }, u.name || u.screen_name),
        badgeFor(u)),
      h('div', { class: 'xfmc-hc-handle' },
        h('a', { href: url, target: '_blank', rel: 'noopener' }, '@' + u.screen_name),
        u.followedBy ? h('span', { class: 'xfmc-hc-fy' }, '关注了你') : null,
        st !== 'real' ? h('span', { class: 'xfmc-tag warn' }, st === 'restricted' ? '账号受限' : '关注数 0') : null),
      u.bio ? h('div', { class: 'xfmc-hc-bio' }, u.bio) : null,
      h('div', { class: 'xfmc-hc-counts' },
        h('a', { href: url + '/following', target: '_blank', rel: 'noopener' }, h('b', null, fmtFull(u.followingCount)), ' 正在关注'),
        h('a', { href: url + '/verified_followers', target: '_blank', rel: 'noopener' }, h('b', null, fmtFull(u.followers)), ' 关注者')),
      known,
      h('a', { class: 'xfmc-hc-profile', href: url, target: '_blank', rel: 'noopener' }, '查看个人资料'),
    ];
  }

  function placeCard(anchor) {
    const a = anchor.getBoundingClientRect();
    const c = R.card;
    const w = c.offsetWidth;
    const ch = c.offsetHeight;
    let left = Math.max(8, Math.min(window.innerWidth - w - 8, a.left - 12));
    let top = a.bottom + 8;
    if (top + ch > window.innerHeight - 8) top = Math.max(8, a.top - ch - 8);
    c.style.left = left + 'px';
    c.style.top = top + 'px';
  }
  function showCard(anchor, u) {
    clearTimeout(HOVER.hideTimer);
    HOVER.uid = u.id;
    HOVER.anchor = anchor;
    loadProfile(u);
    R.card.replaceChildren(...cardFor(u).filter(Boolean));
    R.card.hidden = false;
    placeCard(anchor);
  }
  function hideCard(now) {
    clearTimeout(HOVER.timer);
    clearTimeout(HOVER.hideTimer);
    const go = () => {
      R.card.hidden = true;
      HOVER.uid = null;
    };
    if (now) go();
    else HOVER.hideTimer = setTimeout(go, 250);
  }

  // （悬停事件的真实绑定在 buildRoot() -> bindListHover()，因为 R.list 在面板构建后才存在）

  // ================= 导出 / 导入 / 清空 =================
  function download(name, content, type) {
    const a = h('a', { href: URL.createObjectURL(new Blob([content], { type })), download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  function exportCsv() {
    const st = XF.getState();
    const list = UI.list || [];
    if (!list.length) return XF.log('warn', '当前列表为空');
    const STATE_TEXT = { real: '真的取关', restricted: '账号受限', cleared: '关注数为0' };
    let rows;
    if (UI.tab === 'collect') {
      rows = [['名称', '用户名', '主页', '粉丝数', '蓝V', '状态', '来源', '采集时间']].concat(
        list.map((c) => [c.name, '@' + c.screen_name, location.origin + '/' + c.screen_name, c.followers, c.blue ? '是' : '否', c.status, c.source, fmtDate(c.queuedAt)])
      );
    } else {
      rows = [['名称', '用户名', '主页', '粉丝数', '蓝V', '状态', '备注']].concat(
        list.map((u) => [
          u.name, '@' + u.screen_name, location.origin + '/' + u.screen_name, u.followers, u.blue ? '是' : '否',
          UI.tab === 'unfollowed' ? STATE_TEXT[accountState(u)] : UI.tab === 'followers' ? '未回关（回关候选）' : u.followedBy ? '互关' : '未回关',
          [u.detectedAt ? '发现于 ' + fmtDate(u.detectedAt) : '', (st.followLog[u.id] || {}).at ? '工具关注于 ' + fmtDate(st.followLog[u.id].at) : '', (st.unfollowSuggestions || {})[u.id] ? '未回关建议' : ''].filter(Boolean).join('；'),
        ])
      );
    }
    const csv = '\ufeff' + rows.map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
    const names = { following: '互关管理', unfollowed: '取关了我', followers: '粉丝回关', collect: '获客候选' };
    download(`x-${names[UI.tab]}-${XF.today()}.csv`, csv, 'text/csv;charset=utf-8');
    XF.log('ok', `已导出 ${list.length} 条到 CSV`);
  }

  function exportJson() {
    const st = XF.getState();
    download(`x-mutual-checker-backup-${XF.today()}.json`, JSON.stringify({ viewerId: XF.getViewerId(), exportedAt: Date.now(), state: st }, null, 2), 'application/json');
    XF.log('ok', '已导出全部数据');
  }

  function exportLogs() {
    const st = XF.getState();
    const text = (st.logs || []).map((e) => `[${fmtDate(e.t)}] [${e.level}] ${e.msg}`).join('\n');
    download(`x-mutual-checker-logs-${XF.today()}.log`, text, 'text/plain;charset=utf-8');
  }

  function importJson(e) {
    const file = e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const data = JSON.parse(reader.result);
        if (!data.state) throw new Error('格式不对');
        if (!confirm('导入会覆盖当前账号的全部本地数据（扫描结果、候选池、日志），确定？')) return;
        XF.setState(Object.assign(XF.defaultState(), data.state));
        await XF.saveState();
        XF.log('ok', '数据已导入');
        render();
      } catch (err) {
        XF.log('err', '导入失败：' + err.message);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  function clearData() {
    if (!confirm('确定清空当前账号的全部本地数据？扫描结果、候选池、日志、配额都会重置。')) return;
    chrome.storage.local.remove('xfmc_' + XF.getViewerId()).then(() => {
      XF.setState(XF.defaultState());
      XF.log('info', '数据已清空');
      render();
    });
  }

  // ================= 引擎回调 =================
  XF.onScanDone = (kind, res) => {
    XF.task = { phase: null, count: 0, total: 0, t0: 0, note: '' };
    if (res && res.added) setTab('unfollowed');
    else render();
  };
  XF.onCollectChange = () => {
    if (UI.tab === 'collect') render();
  };
  XF.onCandidatesChange = () => {
    if (UI.tab === 'collect') renderList();
  };
  XF.onAutoFollowChange = () => {
    if (UI.tab === 'collect') render();
  };
  XF.onSuggestionsChange = () => {
    if (UI.tab === 'unfollowed' || UI.tab === 'following') renderList();
  };
  XF.onLog = () => {
    if (UI.tab === 'logs' && !R.panel.hidden) renderLogs(XF.getState());
  };

  function renderList() {
    const st = XF.getState();
    if (!st || R.panel.hidden) return;
    ({ following: renderFollowing, unfollowed: renderUnfollowed, followers: renderFollowers, collect: renderCollect }[UI.tab] || (() => {}))(st);
    renderFoot(st);
  }

  // 进度定时刷新（预计时间等）
  setInterval(() => {
    if (XF.task.phase && !R.panel.hidden) renderProgress();
  }, 1000);

  // 回关检查：每 10 分钟自动跑一次（有到期账号时）
  setInterval(async () => {
    const st = XF.getState();
    if (!st || !UI.enabled) return;
    const set = XF.getSettings();
    const now = Date.now();
    const hasDue = Object.values(st.followLog || {}).some(
      (log) => log.status === 'followed' && (!log.checkedAt || now - log.checkedAt >= 7 * 86400e3) && now - log.at >= set.followBackCheckDays * 86400e3
    );
    if (hasDue && !XF.task.phase) ENG.checkFollowBacks();
  }, 10 * 60e3);

  // ================= 开关与初始化 =================
  function setEnabled(on) {
    UI.enabled = on;
    if (on) {
      if (!root.isConnected) buildRoot();
      chrome.storage.local.get('xfmc_dock_y').then(({ xfmc_dock_y }) =>
        placeDock(typeof xfmc_dock_y === 'number' ? xfmc_dock_y * window.innerHeight : null)
      );
      render();
    } else {
      if (XF.task.phase) stopCurrentTask();
      ENG.stopCollection();
      ENG.stopAutoFollow();
      ENG.stopUnfollow();
      if (root.isConnected) root.remove();
      root.replaceChildren(); // 彻底清掉 dock/panel/card，防止重开时叠出第二套
    }
  }

  async function init() {
    // 等页面就绪 + 身份
    const viewerId = await XF.identifyViewer();
    if (!viewerId) {
      // 未登录：仍然注入界面，等登录后自动出现
      XF.log('info', '还没识别到登录账号，登录后插件会自动显示');
      const t = setInterval(async () => {
        const id = await XF.identifyViewer();
        if (id) {
          clearInterval(t);
          boot();
        }
      }, 3000);
      return;
    }
    boot();
  }

  let booted = false;
  async function boot() {
    if (booted) return;
    booted = true;
    await XF.loadSettings();
    await XF.loadState();
    if (!XF.getState().toolStats.firstUseAt) {
      XF.getState().toolStats.firstUseAt = Date.now();
      await XF.saveState();
    }
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === 'local' && changes.xfmc_enabled) {
        const v = changes.xfmc_enabled.newValue;
        setEnabled(!!(v && v.xfmc_enabled));
      }
    });
    const { xfmc_enabled } = await chrome.storage.local.get('xfmc_enabled');
    setEnabled(!!(xfmc_enabled && xfmc_enabled.xfmc_enabled));
    // 主题监听
    new MutationObserver(XF.scheduleTheme).observe(document.body, { attributes: true, attributeFilter: ['style', 'class'] });
    new MutationObserver(XF.scheduleTheme).observe(document.head, { subtree: true, attributes: true, attributeFilter: ['content'] });
    XF.log('info', 'X 互关管家已加载。点工具栏图标开/关，开启后右下角出现浮窗按钮。');
  }

  // 调试/测试钩子（冒烟测试用，不影响功能）
  XF.__ui = { UI, R, setTab, render, buildRoot, togglePanel };

  init();
})();