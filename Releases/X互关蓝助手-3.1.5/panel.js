(() => {
  if (globalThis.__circlePanel) return;
  globalThis.__circlePanel = true;
  const api = globalThis.browser || chrome, db = api.storage.local, model = globalThis.XRelations;
  const el = (tag, text, cls) => {
    const n = document.createElement(tag);
    if (text != null) n.textContent = text;
    if (cls) n.className = cls;
    return n;
  };
  function button(label, fn, cls) {
    const b = el('button', label, cls);
    b.type = 'button'; b.onclick = fn;
    return b;
  }
  function link(label, path, cls) {
    const a = el('a', label, cls);
    a.href = 'https://x.com/' + path; a.target = '_blank'; a.rel = 'noopener noreferrer';
    return a;
  }
  const host = el('div'); host.id = 'xfmc-root';
  const root = host.attachShadow({mode:'closed'});
  const style = el('style', `
    :host{all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483646!important}
    *{box-sizing:border-box} [hidden]{display:none!important}
    .wrap{--bg:#fff;--fg:#142037;--dim:#536681;--soft:#f1f5fb;--line:#dde5ef;--blue:#125aca;--accent:#e6f0ff;--green:#04765e;--amber:#a54b05;color:var(--fg);font:14px/1.5 system-ui,sans-serif;color-scheme:light}
    .dark{--bg:#101a29;--fg:#eff5ff;--dim:#acbad1;--soft:#1a293d;--line:#30425a;--blue:#89baff;--accent:#193969;--green:#62d9b8;--amber:#ffc083;color-scheme:dark}
    button,a,input{font:inherit;color:inherit}button,a{cursor:pointer;border:0;text-decoration:none;border-radius:10px;background:var(--soft);padding:7px 10px;font-weight:550;white-space:nowrap}
    button:hover,a:hover{color:var(--blue);background:var(--accent)}:focus-visible{outline:2px solid var(--blue);outline-offset:-2px}
    button:disabled{opacity:.45;cursor:default}.primary,.fab,.primary:hover,.fab:hover{color:white;background:#1765db}
    .fab,.panel{position:fixed;pointer-events:auto;right:16px;box-shadow:0 10px 38px #04153133,0 2px 6px #04153118}
    .fab{top:50%;right:16px;bottom:auto;transform:translateY(-50%);width:46px;height:46px;border-radius:16px;font:600 26px/1 system-ui;display:grid;place-items:center;padding:0;background:linear-gradient(135deg,#168af2,#334dd3);touch-action:none;user-select:none;cursor:grab}
    .fab.placed{right:auto;bottom:auto}
    .fab:active{cursor:grabbing}
    .panel{bottom:16px;width:min(510px,calc(100vw - 32px));height:min(690px,calc(100vh - 32px));height:min(690px,calc(100dvh - 32px));border:1px solid var(--line);border-radius:21px;background:var(--bg);display:flex;flex-direction:column;overflow:hidden}
    .bar,nav,footer,.row,.group,.filters{display:flex;align-items:center;gap:7px}.bar,nav,footer{flex:none;padding:12px 16px}.bar{padding-bottom:8px}.grow{flex:1;min-width:0}.title{font-size:17px;font-weight:750;letter-spacing:.2px}small,.note{font-size:12px;color:var(--dim);overflow-wrap:anywhere}
    nav{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));padding:4px 14px 10px;gap:3px;border-bottom:1px solid var(--line)}nav button{padding:8px 0;background:transparent;color:var(--dim)}button[aria-pressed=true]{color:var(--blue);background:var(--accent);font-weight:700}
    main{overflow:auto;overscroll-behavior:contain;flex:1;min-height:0;padding:12px 15px}.group,.filters{flex-wrap:wrap;margin-bottom:10px}.group a,.filters button,.group button{font-size:13px;padding:6px 9px}.stats{display:grid;grid-template-columns:repeat(3,1fr);gap:7px;margin:0 0 12px}.stats button{text-align:left;font-size:12px;color:var(--dim)}.stats strong{display:block;font-size:22px;font-variant-numeric:tabular-nums;color:var(--fg)}
    input[type=search]{width:100%;min-width:100px;flex:1;border:1px solid var(--line);border-radius:10px;background:var(--soft);padding:8px 10px}label{display:flex;align-items:center;gap:4px;font-size:13px}input{accent-color:#1765db}
    .note{line-height:1.65;margin:7px 0 12px}.row{padding:12px 0;border-bottom:1px solid var(--line);font-size:13px}.row a,.row button{padding:5px 7px;font-size:12px}.name{display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:680;font-size:14px}.badge{color:var(--blue);margin-left:4px;font-size:12px}.status{font-size:12px;color:var(--amber)}.yes{color:var(--green)}.empty{text-align:center;padding:30px 10px;color:var(--dim)}
    footer{border-top:1px solid var(--line);padding:10px 14px;font-size:12px}footer .grow{overflow-wrap:anywhere;max-height:48px;overflow:auto}footer button{padding:6px 8px}.author{display:inline-flex;align-items:center;gap:5px;color:var(--blue);background:var(--accent);padding:6px 9px;border:1px solid color-mix(in srgb,var(--blue) 20%,transparent)}.author-icon{font:800 13px/1 system-ui}.author:hover{color:white;background:#111;border-color:#111}.dark .author:hover{color:#111;background:#fff;border-color:#fff}.error{color:var(--amber)}
    .bar{padding:15px 17px 11px}.brand{display:grid;place-items:center;width:36px;height:36px;border-radius:12px;background:var(--accent);color:var(--blue);font-size:23px;margin-right:4px}
    .bar button{font-size:13px}.bar button:last-child{background:transparent;font-size:21px;line-height:1;padding:7px;color:var(--dim)}
    nav{gap:0;padding:0 12px}nav button,nav button[aria-pressed=true]{background:transparent;border-radius:0;padding:11px 0;border-bottom:3px solid transparent}nav button[aria-pressed=true]{border-color:var(--blue)}
    .guide{padding:13px 14px;background:var(--soft);border-radius:15px;margin-bottom:14px}.guide b{font-size:15px}.guide .group{margin:9px 0 0}.guide .note{margin:4px 0}.guide .group :not(.primary){background:var(--bg)}
    .step{display:flex;align-items:center;gap:8px;margin:8px 0;color:var(--dim);font-size:13px}.step span{flex:1;color:var(--fg);font-weight:600}.step small{display:block;font-weight:400}.step a,.step button{font-size:12px;background:var(--bg);color:var(--blue);padding:6px 8px}.step .primary{color:white;background:#1765db}.step i{font:600 12px system-ui;color:var(--blue);background:var(--accent);border-radius:50%;padding:4px;width:23px;text-align:center}
    summary{cursor:pointer;color:var(--blue);font-weight:600;font-size:13px}details.guide{padding:10px 12px}summary:focus-visible{border-radius:4px}
    .stats button{font-size:13px;padding:10px 11px;background:var(--bg);border:1px solid var(--line);border-radius:12px}.stats button[aria-pressed=true]{border-color:var(--blue);background:var(--accent);color:var(--blue)}.stats strong{font-size:23px}.stats button[aria-pressed=true] strong{color:var(--blue)}
    .filters{gap:3px}.filters button{background:transparent;color:var(--dim);padding:5px 8px}.filters button[aria-pressed=true]{background:var(--accent);color:var(--blue)}.filterbar{padding:0 0 10px;margin:0;border-bottom:1px solid var(--line)}
    .row{padding:12px 2px}.row small{display:block;overflow-wrap:anywhere}.row button{background:none;color:var(--dim)}.row a{color:var(--blue);background:var(--accent)}.row .status{display:inline-block;margin-top:3px}.row .status.yes{color:var(--green)}.row .name{line-height:1.5}.empty{font-size:13px;padding:24px 2px}.empty button{display:block;margin:12px auto}
    .heading{font-size:15px;font-weight:700;margin-bottom:5px}.caption{font-size:12px;color:var(--dim);margin:5px 0 11px}.amount{color:var(--dim);font-size:12px}.clear{font-size:12px;padding:5px 8px;color:var(--blue)}footer{background:var(--bg)}footer button{color:var(--blue)}
    @media(max-width:430px){.panel{right:6px;bottom:6px;width:calc(100vw - 12px);height:calc(100dvh - 12px)}.row{flex-wrap:wrap}.row .grow{min-width:95px}.bar,nav,main,footer{padding:8px}.title{font-size:15px}nav{padding:0 4px}nav button{font-size:13px}.stats{gap:4px}.stats button{padding:6px;font-size:12px}.guide{padding:10px}.step{gap:4px}.step span{font-size:12px}.brand{display:none}}
    @media(max-height:390px){.panel{bottom:4px;height:calc(100vh - 8px)}.bar,nav,footer{padding:3px 9px}.bar small{display:none}}
  `);
  const wrap = el('div',null,'wrap'), panel = el('section',null,'panel');
  panel.setAttribute('aria-label','X互关蓝助手'); panel.hidden = true;
  let drag = null, suppressClick = false, savedPosition;
  const fab = button('⇄', e => {
    if (suppressClick && e?.detail) { suppressClick = false; return; }
    show(true);
  }, 'fab');
  fab.title = '点击打开X互关蓝助手 · 按住拖动位置'; fab.setAttribute('aria-label',fab.title);
  const unit = n => Math.max(0, Math.min(1, n));
  function placeFab(pos) {
    fab.classList.toggle('placed', Number.isFinite(pos?.x) && Number.isFinite(pos?.y));
    if (!Number.isFinite(pos?.x) || !Number.isFinite(pos?.y)) {
      fab.style.left = fab.style.top = '';
      return;
    }
    // 46px 按钮，四周各留 8px；随视口自动缩放可拖动范围。
    const axis = n => `calc(8px + ${unit(n)} * max(0px, 100% - 62px))`;
    fab.style.left = axis(pos.x); fab.style.top = axis(pos.y);
  }
  fab.onpointerdown = e => {
    if (drag || !e.isPrimary || e.button !== 0) return;
    const r = fab.getBoundingClientRect();
    fab.setPointerCapture(e.pointerId);
    suppressClick = false;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, left:r.left, top:r.top};
  };
  fab.onpointermove = e => {
    if (drag?.id !== e.pointerId) return;
    const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
    if (!drag.pos && Math.hypot(dx,dy) < 5) return;
    drag.pos = {
      x:unit((drag.left + dx - 8) / Math.max(1, document.documentElement.clientWidth - 62)),
      y:unit((drag.top + dy - 8) / Math.max(1, document.documentElement.clientHeight - 62))
    };
    placeFab(drag.pos);
  };
  fab.onpointerup = e => {
    if (drag?.id !== e.pointerId) return;
    const pos = drag.pos; drag = null;
    if (!pos) return;
    suppressClick = true; savedPosition = pos;
    db.set({circleFab:pos}).catch(() => notice('浮标位置未保存',true));
  };
  fab.onpointercancel = fab.onlostpointercapture = e => {
    if (drag?.id === e.pointerId) { drag = null; placeFab(savedPosition); }
  };
  const bar = el('div',null,'bar'), brand = el('div',null,'grow'), account = el('small');
  brand.append(el('div','X互关蓝助手','title'),account);
  const theme = button('', async () => {
    dark = !dark; paint();
    try { await db.set({circleDark:dark}); } catch { notice('主题未保存',true); }
  });
  function paint() { wrap.classList.toggle('dark',dark); theme.textContent = dark ? '☀ 浅色' : '☾ 深色'; }
  const close = button('×',() => show(false)); close.setAttribute('aria-label','收起');
  bar.append(el('span','⇄','brand'),brand,theme,close);
  const nav = el('nav'), main = el('main'), foot = el('footer'), msg = el('div','','grow'); msg.setAttribute('role','status');
  const exportBtn = button('导出 CSV',exportList), amount=el('span','','amount');
  const author=link('关注作者','svipghy','author');author.title='在 X 关注作者 @svipghy';author.setAttribute('aria-label','在 X 关注作者 @svipghy');
  author.prepend(el('span','𝕏','author-icon'));
  foot.append(msg,amount,author,exportBtn);
  panel.append(bar,nav,main,foot); wrap.append(fab,panel); root.append(style,wrap);
  panel.onkeydown = e => { e.stopPropagation(); if(e.key === 'Escape') show(false); };
  nav.setAttribute('aria-label','互关管理');
  const pages = ['查互关','找蓝朋友'];
  const statusText = {'互关':'已互关','未回关':'对方没回关','待回关':'我没回关','待核实':'待核实','异常':'账号异常','候选':'可关注','忽略':'已忽略'};
  const filterHelp = {'互关':'你们已经互相关注。','未回关':'你关注了对方，但对方不在这次的粉丝名单里。','待回关':'对方关注了你，你还没有关注对方。','待核实':'名单不完整、已过期或信息不一致，请重新读取两份名单。','异常':'X 提示这些账号目前不可用。'};
  let guideOpen=false, progressLabel;
  let manual=model.empty();
  let sel=new Set(), scanBusy=false, scanStop=false, batchBusy=false, batchStop=false, resumeSide=null, peopleLimit=15, openedSearchUrl='';
  const sleepP=(a,b)=>new Promise(r=>setTimeout(r,a+Math.random()*(b-a)));
  function xCount(side){
    const a=document.querySelector(`a[href="/${owner}/${side==='out'?'following':'followers'}"]`);
    const m=(a?.innerText||'').replace(/[^\d]/g,'');
    return m?Number(m):null;
  }
  function viewerId(){
    const raw=(document.cookie.match(/(?:^|;\s*)twid=([^;]+)/)||[])[1];
    return decodeURIComponent(raw||'').match(/u=(\d+)/)?.[1]||'';
  }
  function mergeSources(){ state=manual; }
  let active = 0, filter = '全部', query = '', blue = true, limit = 60, current = [], dark = false;
  const HOT_KEYWORDS = ['互关','浇朋友','蓝V互关','真诚交友','新人互关','互关交友','回关','互粉','蓝V互粉','真诚互关','follow','蓝v','followers','FollowForFollow','MutualFollow','蓝V认证','蓝V互助','推特交友','推特互关','推特新人','交友扩列','全球交友','FollowBack','FollowMe','BlueCheck','VerifiedAccounts','NewToX','XCommunity','MakeFriends','AestheticMedicine','BlueTick','Verified','VerifiedFollowBack','BlueCheckFollowBack','F4F','#Follow4Follow','likeforlike'];
  const pickKeyword = () => HOT_KEYWORDS[Math.floor(Math.random()*HOT_KEYWORDS.length)];
  const cleanKeyword = q => String(q||'').replace(/\s*filter:blue_verified\s*/gi,' ').replace(/\s+/g,' ').trim();
  let owner, enabled = false, state = model.empty(), capture, busy = false, epoch = 0, ready = false;
  let keywordDraft, composing = false, pendingRender = false;
  panel.oncompositionstart = () => { composing = true; };
  panel.oncompositionend = () => {
    composing = false;
    if (pendingRender) setTimeout(() => { if(pendingRender) render(); },0);
  };
  const viewer = () => model.handle(document.querySelector('a[data-testid="AppTabBar_Profile_Link"]')?.getAttribute('href'));
  const key = () => 'circle2:' + owner;
  const time = t => t ? new Date(t).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}) : '未记录';
  function notice(text, error=false) { msg.textContent = text; msg.classList.toggle('error',error); }
  function show(open) {
    fab.hidden = open; panel.hidden = !open;
    if(open){ render(); close.focus(); } else fab.focus();
  }
  // 从“按兴趣找人 → 去 X 搜索”打开的新标签页带 xfmc=open：直接展开找新朋友主面板。
  function openSearchPanel() {
    if (!enabled || !ready || context() !== 'pool') return;
    let params;
    try { params = new URLSearchParams(location.search); } catch { return; }
    if (params.get('xfmc') !== 'open' || openedSearchUrl === location.href) return;
    openedSearchUrl = location.href;
    active = 1; reset(); blue = true; show(true);
    try {
      params.delete('xfmc');
      const clean = location.pathname + (params.toString() ? '?' + params : '') + location.hash;
      history.replaceState(history.state, '', clean);
    } catch {}
  }
  function reset() { filter = '全部'; query = ''; limit = 60; main.scrollTop = 0; sel.clear(); }
  function go(i) { active = i; reset(); blue = i === 1; if(!capture)notice(''); render(); }
  pages.forEach((p,i) => nav.append(button(p,() => go(i))));
  function mount() {
    if(!enabled){ drag = null; host.remove(); return; }
    if(!host.isConnected){
      document.querySelectorAll('#xfmc-root').forEach(node => node.remove());
      document.body.append(host); placeFab(savedPosition);
    }
    account.textContent = ready ? '@'+owner+' · 本机记录' : '等待识别 X 账号'; paint(); render();
  }
  let switchRevision=0;
  function setEnabled(on){
    switchRevision++;
    if(enabled===on && host.isConnected===on)return;
    enabled=on;
    if(!on){
      drag=null;capture=null;panel.hidden=true;fab.hidden=false;suppressClick=false;
      composing=false;pendingRender=false;notice('');
    }
    mount();
  }
  async function identify() {
    const id = viewer();
    if(owner === id) return;
    const version = ++epoch;
    if(owner){panel.hidden=true;fab.hidden=false;}
    drag = null; ready = false; capture = null;
    owner = id; state = model.empty(); active = context()==='pool'?1:0; guideOpen=false;keywordDraft=undefined;blue=active===1;composing=false;pendingRender=false;current=[];reset();notice('');
    mount();
    
    if(!id) return;
    try {
      const name = key(), values = await db.get(name);
      if(version !== epoch) return;
      manual=values[name]||model.empty();
      mergeSources();ready = true;  mount();
    } catch { if(version === epoch){owner=undefined;ready=false;mount();notice('暂时无法读取记录，正在重试',true);} }
  }
  async function change(fn) {
    if(busy || !ready || viewer() !== owner || !enabled) return false;
    const version = epoch, name = key(); busy = true;
    try {
      const write = async () => {
        const next = structuredClone((await db.get(name))[name] || model.empty());
        if(version !== epoch || viewer() !== owner || !enabled) return false;
        fn(next); await db.set({[name]:next});
        if(version !== epoch) return false;
        manual=next;mergeSources();return true;
      };
      return navigator.locks ? await navigator.locks.request('xfmc-write-v2',write) : await write();
    } catch(e) { notice('保存失败：'+e.message,true); return false; }
    finally { busy = false; render(); }
  }
  function context() {
    const path = location.pathname.toLowerCase().replace(/\/$/,'');
    if(path === '/'+owner+'/following') return 'out';
    if(path === '/'+owner+'/followers') return 'fans';
    if(path === '/search' && new URLSearchParams(location.search).get('f') === 'user') return 'pool';
    return '';
  }
  const labels = {out:'关注',fans:'粉丝',pool:'候选'};
  function sample() {
    const c = capture;
    if(!c || c.saving) return;
    if(!enabled || c.url !== location.href || c.owner !== viewer() || c.side !== context()) {
      capture = null; notice('页面已切换，未覆盖原名单'); render(); return;
    }
    const before = c.rows.size;
    for(const cell of document.querySelectorAll('[data-testid="primaryColumn"] section [data-testid="UserCell"], [data-testid="primaryColumn"] [role="region"] [data-testid="UserCell"]')) {
      if(cell.closest('aside,[data-testid="sidebarColumn"]')) continue;
      const u = model.readCell(cell,c.side);
      if(u && u.id !== owner && (c.side !== 'pool' || !u.following)) c.rows.set(u.id,u);
    }
    if(before !== c.rows.size){
      notice('已读取 '+c.rows.size+' 人');
      if(progressLabel)progressLabel.textContent='正在读取'+labels[c.side]+' · '+c.rows.size+' 人';
    }
  }
  function start() {
    const side = context();
    if(!side || busy || !ready || owner !== viewer()) return notice('请在自己的关注、粉丝或用户搜索页开始',true);
    capture = {url:location.href, owner, side, rows:new Map(), previous:manual.times[side]};
    notice('从列表顶部向下滚动，读到末尾后保存'); sample(); render();
  }
  async function finish(full) {
    sample(); const c = capture;
    if(!c || c.saving || busy) return;
    if(!c.rows.size) return notice('没有识别到账号，原名单未修改',true);
    if(full && !confirm(`已读 ${c.rows.size} 人。请确认从列表顶部读到底、人数与 X 一致。确定后替换上次${labels[c.side]}名单；不确定请取消并选“只存已读部分”。`)) return;
    c.saving = true;
    const ok = await change(s => {
      if(c.url !== location.href) throw Error('页面发生变化');
      if(c.side!=='pool' && s.times[c.side]!==c.previous) throw Error('另一页已更新这份名单，请取消读取后重新开始');
      const rows = [...c.rows.values()];
      if(c.side === 'pool') rows.unshift(...s.pool);
      model.commit(s,c.side,rows,full,Date.now());
    });
    if(c !== capture) return;
    c.saving = false;
    if(ok){ capture = null; guideOpen=false; go(c.side === 'pool'?1:0); notice('已保存'+labels[c.side]+' '+c.rows.size+' 人'); }
  }
  function controls() {
    progressLabel=null;
    const here=context();
    if(capture){
      const box=el('div',null,'guide'), actions=el('div',null,'group'), pool=capture.side==='pool';
      progressLabel=el('b',`正在读取${labels[capture.side]} · ${capture.rows.size} 人`);
      box.append(progressLabel,el('div',pool?'向下滚动 X 搜索结果，保存想稍后查看的名单。':'在 X 列表里向下滚动。读到底并核对人数后，再保存完整名单。收起面板不会停止读取。','note'));
      if(pool)actions.append(button('保存到备选名单',()=>finish(false),'primary'));
      else actions.append(button('保存完整名单',()=>finish(true),'primary'),button('只存已读部分',()=>finish(false)));
      actions.append(button('取消读取',()=>{if(!busy){capture=null;notice('已取消');render();}}));
      box.append(actions);main.append(box);return;
    }
    if(here==='pool' && active===1){
      const box=el('div',null,'guide'),line=el('div',null,'group'),count=el('input');
      count.type='number';count.min='1';count.max='200';count.value=String(peopleLimit);count.setAttribute('aria-label','扫描人数');count.style.width='86px';
      count.onchange=()=>{peopleLimit=Math.max(1,Math.min(200,Number(count.value)||15));count.value=String(peopleLimit);};
      line.append(el('span','扫描人数'),count);
      if(scanBusy)line.append(button('停止扫描',()=>{scanStop=true;notice('正在停止…');}));
      else line.append(button('自动扫描',scanNewPeople,'primary'));
      box.append(el('b','自动滚动搜索用户'),el('div','设置人数后自动向下滚动；收集够指定人数立即停止，并保存到候选列表。','note'),line);main.append(box);return;
    }
    if(active!==0)return;
    const quick=el('div',null,'guide');
    if(scanBusy){
      quick.append(el('b','正在快速扫描关注列表'),el('div','直接读取 X 网页版的分页数据；进度会显示在底栏。','note'),button('停止扫描',()=>{scanStop=true;XScanner.stop();notice('正在停止…');}));
    }else{
      quick.append(el('b',state.paired?'重新扫描关系':'开始第一次扫描'),el('div','一次读完我的关注，并直接识别“关注了我”。','note'),button('开始快速扫描',fastScan,'primary'));
    }
    main.append(quick);
  }
  function render() {
    if(!enabled)return;
    nav.hidden=exportBtn.hidden=amount.hidden=!ready;
    if(!ready){
      main.replaceChildren(el('div','正在等待 X 账号','heading'),el('div','请登录 X 并等待页面加载，识别到账号后会自动显示名单。','note'));
      return;
    }
    if(composing){pendingRender=true;return;}
    pendingRender=false;
    const focused=root.activeElement;
    const restore=focused?.type==='search' ? [focused.dataset.field,focused.selectionStart,focused.selectionEnd] : null;
    [...nav.children].forEach((b,i)=>b.setAttribute('aria-pressed',String(active===i)));
    const scroll = main.scrollTop;
    main.replaceChildren();
    const all = model.classify(state,Date.now());
    const map = new Map(all.map(u=>[u.id,u]));
    const visible = all.filter(u=>!u.ignored);
    controls();
    const firstUse=active===0 && !state.times.out && !state.times.fans && !all.length;
    if(firstUse){
      current=[];amount.textContent='';exportBtn.hidden=true;
      main.append(el('div','读完后，这里会列出三种关系','heading'));
      for(const k of ['互关','未回关','待回关']){
        const line=el('div',null,'row');line.append(el('b',statusText[k]),el('small',filterHelp[k],'grow'));main.append(line);
      }
      return;
    }
    exportBtn.hidden=false;
    if(active===0){
      const stats = el('div',null,'stats');
      for(const k of ['互关','未回关','待回关']){
        const b = button(statusText[k],()=>choose(k)); b.title=filterHelp[k]; b.append(el('strong',visible.filter(u=>u.status===k && (!blue||u.blue)).length)); b.setAttribute('aria-pressed',String(filter===k)); stats.append(b);
      }
      const filters = el('div',null,'filters');
      const secondary={全部:'全部账号',未回关:'未回关',异常:'账号异常'};
      for(const k of ['全部','未回关','异常']) {const b=button(secondary[k],()=>choose(k));b.setAttribute('aria-pressed',String(filter===k));filters.append(b);}
      main.append(stats,filters);
      if(filterHelp[filter])main.append(el('div',filterHelp[filter],'caption'));
    }
    function choose(k){ filter = filter===k?'全部':k; limit=60; render(); }
    if(active===1){
      const form = el('form',null,'group'), kw=el('input');kw.type='search';kw.placeholder='例如：互关、蓝V互关';kw.value=cleanKeyword(keywordDraft??(context()==='pool'?new URLSearchParams(location.search).get('q'):null)??state.keyword??pickKeyword());kw.required=true;kw.maxLength=100;kw.setAttribute('aria-label','在 X 搜索感兴趣的用户');
      kw.setAttribute('data-field','keyword');kw.oninput=()=>{keywordDraft=kw.value;};
      const shuffle=button('换一个',()=>{keywordDraft=pickKeyword();render();});
      const submit=el('button','去 X 搜索 ↗',context()==='pool'?'':'primary');submit.type='submit';form.append(kw,shuffle,submit);
       form.onsubmit=e=>{ e.preventDefault(); const q=cleanKeyword(kw.value).slice(0,100); kw.value=q; if(q){keywordDraft=q;change(s=>s.keyword=q); window.open('https://x.com/search?f=user&xfmc=open&q='+encodeURIComponent(q),'_blank','noopener,noreferrer');} };
      main.append(el('div','按兴趣找人','heading'),form,el('div','候选账号','heading'),el('div','搜索框已填入热门互关词，打开后只扫蓝 V；勾选后可一键批量关注。','caption'));
    }
    const search=el('div',null,'group filterbar'), input=el('input'), label=el('label','只看蓝 V'), check=el('input');
    input.type='search';input.placeholder=active===1?'在候选名单中查找':'查找昵称或 @用户名';input.setAttribute('aria-label',input.placeholder);input.value=query;check.type='checkbox';check.checked=blue;label.prepend(check);search.append(input,label);
    const results=el('div');
    let selCnt=null,selAct=null,selStop=null;
    if(active===0||active===1){
      const selBar=el('div',null,'group');
      selBar.append(button('全选当前筛选',()=>{current.forEach(u=>sel.add(u.id));render();}),button('清除选择',()=>{sel.clear();render();}));
      selAct=button(active===0?'批量取关':'批量关注',batchGo);
      selCnt=el('span','','caption');
      selStop=button('停止批量',()=>{batchStop=true;notice('已停止批量操作');});selStop.hidden=true;
      selBar.append(selAct,selCnt,selStop);main.append(search,selBar,results);
    }else main.append(search,results);
    input.setAttribute('data-field','filter');
    input.oninput=()=>{query=input.value;limit=60;draw();};check.onchange=()=>{blue=check.checked;limit=60;render();};
    const ignored=new Set(state.ignore), following=new Set(state.out.map(u=>u.id));
    const candidates=new Map(state.pool.map(u=>[u.id,u]));
    for(const u of visible)if(u.status==='待回关')candidates.set(u.id,u);
    const sources=[visible.filter(u=>filter==='全部'||filter===u.status),
      [...candidates.values()].filter(u=>!ignored.has(u.id)&&!following.has(u.id)&&!u.following&&map.get(u.id)?.status!=='互关').map(u=>({...u,status:map.get(u.id)?.status||(u.back?'待回关':'候选')})).sort((a,b)=>Number(b.status==='待回关')-Number(a.status==='待回关')),
    ];
    function draw(){
      const q=query.trim().toLowerCase().replace(/^@/,'');
      current=sources[active].filter(u=>(!blue||u.blue)&&(u.id.includes(q)||u.name.toLowerCase().includes(q)));
      if(selCnt){
        selCnt.textContent=`已选 ${sel.size}`;
        selAct.textContent=`${active===0?'批量取关':'批量关注'}${sel.size?` (${sel.size})`:''}`;
        selAct.disabled=!sel.size||batchBusy||scanBusy;
        selStop.hidden=!batchBusy;
      }
      exportBtn.disabled=!current.length;amount.textContent=`共 ${current.length} 条`;
      search.hidden=active!==0 && !sources[active].length && !query && !blue;
      exportBtn.hidden=search.hidden;amount.hidden=search.hidden;
      results.replaceChildren();
      if(!current.length){
        const filtered=query||blue||filter!=='全部';
        const empty=el('div',filtered?'没有符合条件的账号':['暂无可显示的账号','在 X 用户搜索结果页打开 ⇄，设置人数后点“自动扫描”。'][active],'empty');
        if(filtered)empty.append(button('清除筛选',()=>{blue=active===1;reset();render();},'clear'));
        results.append(empty);
      }
      for(const u of current.slice(0,limit)){
        const row=el('div',null,'row'),info=el('div',null,'grow'),name=el('span',u.name,'name');
        if(active===0||active===1){
          const cb=el('input');cb.type='checkbox';cb.checked=sel.has(u.id);cb.setAttribute('aria-label','选择 @'+u.id);
          cb.onchange=()=>{cb.checked?sel.add(u.id):sel.delete(u.id);draw();};
          row.append(cb);
        }
        if(u.blue||u.verified) name.append(el('span',u.blue?'蓝 V':'已认证','badge'));
        info.append(name,el('small','@'+u.id+(u.at?' · '+time(u.at):'')));info.title=u.name+' @'+u.id;
        const status=u.status;
        const wait=status==='未回关'&&u.waitSince?` · 已观察 ${Math.floor((Date.now()-u.waitSince)/3600000)} 小时`:'';
        info.append(el('span',(statusText[status]||'待核实')+wait,'status'+(status==='互关'?' yes':'')));
        const profile=link((status==='待回关'?'去回关':status==='未回关'?'核对取关':status==='候选'?'去关注':'看主页')+' ↗',u.id);
        profile.title=`打开 @${u.id} 的 X 主页，由你确认操作`;
        row.append(info,profile);results.append(row);
      }
      if(current.length>limit) results.append(button('显示更多',()=>{limit+=60;draw();}));
    }
    draw(); main.scrollTop=scroll;
    if(restore){
      const field=main.querySelector(`input[data-field="${restore[0]}"]`);
      if(field){field.focus({preventScroll:true});field.setSelectionRange(restore[1],restore[2]);}
    }
  }
  async function apiFriend(action,handle){
    const user=state.out.find(u=>u.id===handle)||state.pool.find(u=>u.id===handle)||{id:handle};
    const r=await XScanner.friend(action,user);
    return r.ok?{ok:true}:{ok:false,stop:[401,403,429].includes(r.status),msg:r.error||'操作失败'};
  }
  function batchGo(){
    const list=current.filter(u=>sel.has(u.id));
    if(!list.length)return notice('先勾选要处理的账号',true);
    if(batchBusy||scanBusy||busy)return;
    return active===0?batchUnfollow(list):batchFollow(list);
  }
  async function batchUnfollow(list){
    const est=Math.max(1,Math.round(list.length*3/60));
    if(!confirm(`将取关 ${list.length} 人：\n· 每人间隔 2~4 秒随机，约 ${est} 分钟\n· X 对批量取关有限制，建议每批不超过 50 人\n确定继续？`))return;
    batchBusy=true;batchStop=false;let ok=0,fail=0;const doneIds=[];
    for(let i=0;i<list.length;i++){
      if(batchStop)break;
      notice(`取关中 ${i+1}/${list.length} · 成功 ${ok} 失败 ${fail}`);
      const r=await apiFriend('destroy',list[i].id);
      if(r.stop){notice('已停止：'+r.msg);break;}
      if(r.ok){ok++;doneIds.push(list[i].id);sel.delete(list[i].id);}else fail++;
      if(i<list.length-1&&!batchStop)await sleepP(2000,4000);
    }
    if(doneIds.length)await change(s=>{
      const removed=new Set(doneIds);
      s.out=s.out.filter(u=>!removed.has(u.id));
      s.baseline=(s.baseline||[]).filter(id=>!removed.has(id));
      s.history=(s.history||[]).filter(u=>!removed.has(u.id));
    });
    batchBusy=false;
    notice(`批量取关完成：成功 ${ok}，失败 ${fail}${batchStop?'（已停止）':''}。本地名单已更新`);
    render();
  }
  async function batchFollow(list){
    const est=Math.max(1,Math.round(list.length*4.5/60));
    if(!confirm(`将关注 ${list.length} 人：\n· 每人间隔 3~6 秒随机，约 ${est} 分钟\n· X 对批量关注有限制，建议每批不超过 30 人\n确定继续？`))return;
    batchBusy=true;batchStop=false;let ok=0,fail=0;const done=[];
    for(let i=0;i<list.length;i++){
      if(batchStop)break;
      notice(`关注中 ${i+1}/${list.length} · 成功 ${ok} 失败 ${fail}`);
      const r=await apiFriend('create',list[i].id);
      if(r.stop){notice('已停止：'+r.msg);break;}
      if(r.ok){ok++;done.push(list[i]);sel.delete(list[i].id);}else fail++;
      if(i<list.length-1&&!batchStop)await sleepP(3000,6000);
    }
    if(done.length)await change(s=>{
      const ids=new Set(done.map(u=>u.id));
      s.pool=s.pool.filter(u=>!ids.has(u.id));
      for(const u of done)if(!s.out.some(x=>x.id===u.id))s.out.push({...u,following:true,back:false});
    });
    batchBusy=false;
    notice(`批量关注完成：成功 ${ok}，失败 ${fail}${batchStop?'（已停止）':''}。成功账号已从候选名单移除`);
    render();
  }
  async function scanNewPeople(){
    if(scanBusy||batchBusy||busy||!ready||context()!=='pool')return;
    scanBusy=true;scanStop=false;render();notice(`自动扫描：0 / ${peopleLimit}`);
    const result=await XScanner.scanPeople({limit:peopleLimit,self:owner,blueOnly:true,stopped:()=>scanStop||!enabled,onProgress:p=>notice(`自动扫描蓝 V：${p.count} / ${p.total}`)});
    scanBusy=false;
    if(result.users.length){
      await change(s=>model.commit(s,'pool',[...s.pool,...result.users],false,Date.now()));
      notice(`${result.aborted?'扫描已停止':'扫描完成'}：新增读取 ${result.users.length} 人，候选名单已保存`);
    }else notice(result.aborted?'扫描已停止':'当前页面没有读取到未关注账号',true);
    render();
  }
  async function scanSide(side){
    if(scanBusy||batchBusy||busy||!ready)return null;
    scanBusy=true;scanStop=false;
    const rows=await XScanner.scan(side,{self:owner,stopped:()=>scanStop||!enabled,onProgress:n=>notice('已自动收集 '+n+' 人，继续滚动…')});
    scanBusy=false;
    if(scanStop){notice('已停止扫描，本次未保存');return null;}
    if(!rows.length){notice('没有识别到账号，原名单未修改');return null;}
    const ok=await change(s=>XRelations.commit(s,side,rows,true,Date.now()));
    if(!ok)return null;
    return rows.length;
  }
  async function fastScan(){
    if(scanBusy||batchBusy||busy||!ready)return;
    const uid=viewerId();if(!uid)return notice('没有识别到登录账号，请刷新 X 页面',true);
    scanBusy=true;scanStop=false;render();
    const expected=xCount('out')||state.out.length||0;
    notice(expected?`准备读取约 ${expected} 个关注…`:'准备读取关注列表…');
    const result=await XScanner.scanFollowing({viewerId:uid,expected,onProgress:p=>notice(`快速扫描：已读取 ${p.count}${p.total?' / '+p.total:''} · 第 ${p.page||1} 页`)});
    scanBusy=false;
    if(scanStop||result.aborted){notice(`已停止${result.users?.length?'，保留本次之前的数据':''}`);render();return;}
    if(result.needFallback){
      notice(`${result.error}；请打开“我的关注”后使用滚动模式`,true);render();return;
    }
    if(result.error){notice(result.error,true);render();return;}
    const rows=result.users||[];
    if(!rows.length)return notice('没有读取到关注数据，原记录未修改',true);
    const known=rows.filter(u=>u.back!==null).length;
    if(rows.length>=20&&known<Math.min(10,Math.ceil(rows.length*.2)))return notice('X 返回的关系字段不完整，本次没有覆盖原记录',true);
    const at=Date.now(),ok=await change(s=>model.commitFollowing(s,rows,!!result.complete,at));
    if(ok){const all=model.classify(state,Date.now());notice(`扫描完成：关注 ${rows.length} · 互关 ${all.filter(u=>u.status==='互关').length} · 未回关 ${all.filter(u=>u.status==='未回关').length}`);}
    render();
  }
  async function oneClick(){
    const here=context();
    if(!here)return notice('请先打开我的关注或我的粉丝页',true);
    if(scanBusy||batchBusy||busy||!ready)return;
    const n=await scanSide(here);
    if(n==null){render();return;}
    const other=here==='out'?'fans':'out';
    const fresh=s=>s&&s.full[other]&&s.times[other]>0&&Date.now()-s.times[other]<3600000;
    if(!fresh(manual)){
      try{sessionStorage.setItem('circleResume',other);}
      catch{notice('请打开另一份名单页后再点一次一键扫描',true);return;}
      location.href='/'+owner+'/'+(other==='out'?'following':'followers');
      return;
    }
    const c=model.classify(state,Date.now());
    notice(`扫描对比完成：互关 ${c.filter(u=>u.status==='互关').length} · 未回关 ${c.filter(u=>u.status==='未回关').length} · 待回关 ${c.filter(u=>u.status==='待回关').length}`);
    render();
  }
  function exportList(){
    if(viewer()!==owner || !current.length) return;
    const quote=x=>'"'+String(x).replace(/^([\s]*[=+@-])/g,"'$1").replaceAll('"','""')+'"';
    const csv=[['账号','昵称','蓝V','状态','主页','变化时间'],...current.map(u=>[u.id,u.name,u.blue?'是':'未确认',u.status,'https://x.com/'+u.id,u.at?new Date(u.at).toISOString():''])].map(r=>r.map(quote).join(',')).join('\r\n');
    const url=URL.createObjectURL(new Blob(['\ufeff'+csv],{type:'text/csv;charset=utf-8'}));
    const a=el('a');a.href=url;a.download=owner+'-'+pages[active]+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  }
  const enabledValue = v => (v?.xfmc_enabled ?? v) !== false;
  async function boot(){
    const initialRevision=switchRevision;
    api.storage.onChanged.addListener((changes,area)=>{
      if(area!=='local')return;
      if(changes.circleFab){savedPosition=changes.circleFab.newValue;if(!drag)placeFab(savedPosition);}
      if(changes.circleDark){dark=changes.circleDark.newValue;paint();}
      if(changes.xfmc_enabled)setEnabled(enabledValue(changes.xfmc_enabled.newValue));
      if(ready && changes[key()]){
        if(changes[key()])manual=changes[key()].newValue||model.empty();
        mergeSources();render();
      }
    });
    const prefs=await db.get(['xfmc_enabled','circleDark','circleFab']);
    savedPosition=prefs.circleFab;
    try{resumeSide=sessionStorage.getItem('circleResume');if(resumeSide)sessionStorage.removeItem('circleResume');}catch{resumeSide=null;}
    dark=prefs.circleDark??matchMedia('(prefers-color-scheme: dark)').matches;
    if(initialRevision===switchRevision)setEnabled(enabledValue(prefs.xfmc_enabled));
    else {placeFab(savedPosition);paint();}
    
    const recheck=async()=>{
      const rev=switchRevision;
      try{
        const prefs=await db.get('xfmc_enabled');
        if(rev===switchRevision)setEnabled(enabledValue(prefs.xfmc_enabled));
      }catch{if(!api.runtime?.id)host.remove();}
    };
    document.addEventListener?.('visibilitychange',()=>{if(!document.hidden)recheck();});
    globalThis.addEventListener?.('pageshow',recheck);
    let url=location.href, previousMinute=Math.floor(Date.now()/60000);
    function tick(){
      if(api.runtime && !api.runtime.id){clearInterval(timer);host.remove();return;}
      if(!enabled)return;
      if(!host.isConnected)mount();
      if(viewer()!==owner){identify();return;}
      if(!ready)return;
      openSearchPanel();
      if(resumeSide&&context()===resumeSide){const s=resumeSide;resumeSide=null;scanSide(s).then(()=>render());}
      if(capture)sample();
      const minute=Math.floor(Date.now()/60000);
      if(url!==location.href && context()==='pool') {active=1;keywordDraft=undefined;blue=true;reset();}
      if(url!==location.href || (minute!==previousMinute && !root.activeElement?.matches('input'))){url=location.href;previousMinute=minute;render();}
    }
    const timer=setInterval(tick,500);await identify();
    openSearchPanel();
  }
  boot().catch(e=>console.error('X互关蓝助手初始化失败',e.message));
})();
