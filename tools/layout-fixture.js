const attach=Element.prototype.attachShadow;
let panelRoot,notify;
Element.prototype.attachShadow=function(opts){panelRoot=attach.call(this,opts);return panelRoot;};
const store={'circle2:alice':{out:Array.from({length:120},(_,i)=>({id:'acct'+i,name:'很长的昵称'.repeat(12),back:true,blue:i%2===0})),fans:[],ignore:[],pool:[],history:[],baseline:[],times:{out:Date.now()},full:{}}};
window.browser={storage:{local:{get:async()=>store,set:async v=>Object.assign(store,v)},onChanged:{addListener:f=>notify=f}}};
function checkLayout(w,h){
  try{
    const q=s=>panelRoot.querySelector(s), all=s=>[...panelRoot.querySelectorAll(s)];
    const verify=(v,msg)=>{if(!v)throw Error(msg);};
    const hit=n=>{const r=n.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;verify(r.width>0&&r.height>0&&x>=0&&x<innerWidth&&y>=0&&y<innerHeight&&n.contains(panelRoot.elementFromPoint(x,y)),n.textContent+' obscured '+JSON.stringify(r));};
    verify(innerWidth===w&&innerHeight===h,`size ${innerWidth}x${innerHeight}`);
    const cell=document.createElement('div');
    cell.innerHTML='<a href="/TestUser">云海</a><br><a href="/TestUser">@TestUser</a><span data-testid="icon-verified" style="color:rgb(29,155,240)"></span><div data-testid="userFollowIndicator">关注了你</div><button data-testid="123-unfollow">正在关注</button>';
    document.body.append(cell);const u=XRelations.readCell(cell,'out');
    verify(u?.id==='testuser'&&u.blue&&u.back&&u.following,'WebKit cell parsing');cell.remove();
    for(let i=0;i<3;i++)for(const on of [false,true])notify({xfmc_enabled:{newValue:on}},'local');
    verify(document.querySelectorAll('#xfmc-root').length===1&&all('.fab').length===1,'duplicate');
    const fab=q('.fab');hit(fab);fab.click();verify(!fab.getClientRects().length,'hidden fab');
    const saved=store['circle2:alice'];
    const swap=s=>notify({'circle2:alice':{newValue:s}},'local');
    swap(XRelations.empty());verify(!q('.step') && !q('.stats') && !q('input') && q('.guide .primary')?.textContent==='开始快速扫描','first run quick scan');
    const paired=structuredClone(saved);paired.times.fans=paired.times.out;paired.paired=paired.times.out;paired.full={out:true,fans:true};
    swap(paired);verify(!q('details')&&!q('summary'),'fallback hidden');
    swap(saved);
    const bg=()=>getComputedStyle(q('.panel')).backgroundColor,before=bg();
    hit(q('.bar button'));q('.bar button').click();verify(bg()!==before,'theme');
    for(const tab of all('nav button')){hit(tab);tab.click();verify(tab.getAttribute('aria-pressed')==='true','tab');}
    all('nav button')[0].click();verify(all('.row').length===60,'page size');
    q('.stats button:nth-child(2)').click();verify(q('.clear')&&q('.caption').textContent.includes('对方'),'one-way explanation');q('.clear').click();verify(all('.row').length===60,'reset filters');
    const main=q('main');verify(main.scrollWidth<=main.clientWidth+1,'horizontal overflow');
    main.scrollTop=main.scrollHeight;all('nav button').forEach(hit);hit(q('footer button'));
    all('nav button')[1].click();
    const kw=q('form input');kw.focus();kw.value='draft';kw.dispatchEvent(new Event('input'));
    notify({'circle2:alice':{newValue:store['circle2:alice']}},'local');
    verify(q('form input').value==='draft' && panelRoot.activeElement===q('form input'),'draft or focus lost on cross-tab save');
    all('nav button')[0].click();const blue=q('input[type=checkbox]');blue.click();
    verify(q('.stats strong').textContent===String(store['circle2:alice'].out.filter(u=>u.blue).length),'filtered count');
    q('input[type=checkbox]').click();q('.bar button:last-child').click();hit(fab);
    notify({circleFab:{newValue:{x:1,y:1}}},'local');hit(fab);const r=fab.getBoundingClientRect();verify(Math.abs(r.right-innerWidth+8)<1&&Math.abs(r.bottom-innerHeight+8)<1,'edge clamp '+JSON.stringify(r));
    return `PASS ${w}x${h}: HTML cell, layout, hit tests, 2 tabs, theme, scrolling, single dock, keyword focus, blue counts`;
  }catch(e){return 'FAIL '+e.message;}
}
