const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const test=require('node:test');
const load=f=>require(path.resolve(__dirname,'..',f));
load('relations.js');
const m=global.XRelations, t=Date.now(), user=(id,props={})=>({id,name:id,...props});
function pair(s,at,fan='a'){
  m.commit(s,'out',[user('a'),user('b')],true,at);
  m.commit(s,'fans',[user(fan)],true,at+1);
}
test('首次基线、掉关去重、重新互关',()=>{
  const s=m.empty();pair(s,t);assert.equal(s.history.length,0);
  pair(s,t+100,'b');pair(s,t+200,'b');assert.deepEqual(s.history.map(x=>x.id),['a']);
  pair(s,t+300);assert.equal(m.classify(s,t+302)[0].status,'互关');
});
test('不完整、过期、单边刷新不得推断未回关',()=>{
  const s=m.empty();pair(s,t);assert.equal(m.classify(s,t+2)[1].status,'未回关');
  assert.equal(m.classify(s,t+86400010)[1].status,'待核实');
  m.commit(s,'fans',[user('c')],false,t+10);assert.equal(s.history.length,0);
  assert(m.classify(s,t+11).every(u=>u.status==='待核实'));
  m.commit(s,'fans',[user('c')],true,t+20);assert.equal(s.history.length,0);
  m.commit(s,'out',[user('a')],true,t+4000000);assert.equal(s.history.length,0);
});
test('异常、矛盾、忽略与重复记录',()=>{
  const s=m.empty();m.commit(s,'out',[user('a'),user('a'),user('b',{abnormal:true})],true,t);
  m.commit(s,'fans',[user('a',{notFollowing:true}),user('d',{notFollowing:true})],true,t+10);
  s.ignore.push('d');const r=m.classify(s,t+20);assert.deepEqual(r.map(u=>u.status),['待核实','异常','待回关']);assert(r[2].ignored);
  assert.throws(()=>m.commit(s,'fans',[],true,t+21));assert.equal(s.fans.length,2);
});
test('矛盾记录不能进入互关基线，也不能制造掉关历史',()=>{
  const s=m.empty();m.commit(s,'out',[user('a')],true,t);
  m.commit(s,'fans',[user('a',{notFollowing:true})],true,t+1);
  pair(s,t+2,'b');assert.equal(s.history.length,0);
});
test('较早采集的一侧满 24 小时即不再判定未回关',()=>{
  const s=m.empty();m.commit(s,'out',[user('a')],true,t);
  m.commit(s,'fans',[user('b')],true,t+1800000);
  assert.deepEqual(m.classify(s,t+86400001).map(u=>u.status),['待核实','待核实']);
});
test('只存部分保留未读账号，且不能将旧记录当作当前互关',()=>{
  const s=m.empty();pair(s,t);m.commit(s,'out',[user('b')],false,t+50);
  assert.deepEqual(s.out.map(u=>u.id).sort(),['a','b']);
  assert.equal(m.classify(s,t+51).find(u=>u.id==='a').status,'待核实');
});
test('个人链接支持站内绝对地址和查询参数，不接受站外或多级路径',()=>{
  assert.equal(m.handle('https://x.com/Ab_c?ref=profile'),'ab_c');assert.equal(m.handle('/Ab_c/'),'ab_c');
  for(const s of ['https://example.org/alice','/alice/status/1','//bad.example/a','/alice/../bob']) assert.equal(m.handle(s),undefined);
});
test('简介文案不能伪造互关或账号异常',()=>{
  const c=cell('a');c.innerText+='\nFollows you\nAccount suspended';const u=m.readCell(c,'out');assert.equal(u.back,false);assert.equal(u.abnormal,false);
});
test('用户名同一行带标记，且头像旁的认证标识不在链接内',()=>{
  const c=cell('Alice');c.innerText='Alice\n@Alice 关注了你';
  c.querySelector=q=>q.includes('icon-verified')?{getAttribute:()=> 'Blue verified'}:q.includes('userFollowIndicator')?{}:null;
  const u=m.readCell(c,'out');assert.equal(u?.id,'alice');assert(u.back&&u.blue);
});
let shadow, tick, onChange, owner='alice', cells=[];
class Element {
  style={};
  getBoundingClientRect(){return {left:938,top:660};}
  setPointerCapture(){}
  constructor(tag){this.tag=tag;this.children=[];this.attrs={};this.hidden=false;this.textContent='';this.classList={toggle:(c,v)=>this[c]=v};}
  append(...nodes){this.children.push(...nodes);nodes.forEach(n=>n.parent=this);}
  prepend(n){this.children.unshift(n);}
  replaceChildren(...nodes){this.children=[];this.append(...nodes);}
  remove(){if(this.parent)this.parent.children=this.parent.children.filter(x=>x!==this);}
  get isConnected(){return document.body.children.includes(this);}
  setAttribute(k,v){this.attrs[k]=v;}
  attachShadow(){return shadow=new Element('shadow');}
  focus(){}
  click(){return this.onclick();}
  all(){return [this,...this.children.flatMap(x=>x.all())];}
}
function cell(id,following=true){return {innerText:`${id}\n@${id}`,closest:()=>null,querySelector:()=>null,querySelectorAll:q=>q==='a[href]'?[{getAttribute:()=>'/'+id,querySelector:()=>null}]:[{dataset:{testid:following?'123-unfollow':'123-follow'}}]};}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
test('浮标、主题、导航、读取、候选、忽略、换号完整交互',async()=>{
  const store={};global.chrome={storage:{local:{get:async k=>Object.fromEntries([k].flat().map(x=>[x,structuredClone(store[x])])),set:async d=>Object.assign(store,structuredClone(d))},onChanged:{addListener:f=>onChange=f}}};
  global.location=new URL('https://x.com/alice/following');global.matchMedia=()=>({matches:true});global.confirm=()=>true;
  global.document={body:new Element('body'),createElement:t=>new Element(t),querySelector:()=>({getAttribute:()=>'/'+owner}),querySelectorAll:q=>q==='#xfmc-root'?document.body.children:cells};
  const timer=global.setInterval;global.setInterval=f=>{tick=f;};load('panel.js');await flush();global.setInterval=timer;
  const get=t=>{const n=shadow.all().find(x=>x.textContent===t);assert(n,'找不到 '+t);return n;};
  const click=async t=>{await get(t).click();await flush();};
  const wrap=shadow.children[1], [fab,panel]=wrap.children;
  document.documentElement={clientWidth:1000,clientHeight:800};
  const press={pointerId:1,isPrimary:true,button:0,clientX:950,clientY:680};
  fab.onpointerdown(press);fab.onpointermove({...press,clientX:-50,clientY:1000});fab.onpointerup(press);
  fab.onclick({detail:1});assert(panel.hidden);assert.deepEqual(store.circleFab,{x:0,y:1});
  const previous=fab.style.left;
  fab.onpointerdown(press);fab.onpointermove({...press,clientX:500});assert.notEqual(fab.style.left,previous);
  fab.onpointercancel(press);assert.equal(fab.style.left,previous);
  fab.onpointerdown(press);fab.onpointermove({...press,clientX:952});fab.onpointerup(press);
  fab.onclick({detail:1});assert(!panel.hidden);await click('×');
  assert(panel.hidden);await click('⇄');assert(!panel.hidden&&fab.hidden);
  await click('☀ 浅色');assert.equal(wrap.dark,false);await click('☾ 深色');assert(wrap.dark);
  for(const tab of ['找新朋友','查互关']){await click(tab);const selected=panel.children[1].children.filter(n=>n.attrs['aria-pressed']==='true');assert.deepEqual(selected.map(n=>n.textContent),[tab]);}
  assert(!shadow.all().some(n=>n.textContent==='互关变化'||n.textContent==='已忽略'));
  assert(!shadow.all().some(n=>n.textContent.includes('滚动模式备用方案')));
  assert(!shadow.all().some(n=>n.textContent==='待核实'));
  assert(shadow.all().some(n=>n.textContent==='一次读完我的关注，并直接识别“关注了我”。'));
  const author=get('关注作者');assert.equal(author.href,'https://x.com/svipghy');assert.equal(author.target,'_blank');assert.match(author.title,/@svipghy/);
  for(let i=0;i<8;i++)for(const on of [false,true]){onChange({xfmc_enabled:{newValue:on}},'local');assert.equal(document.body.children.length,Number(on));assert.equal(wrap.children.length,2);}
  await click('⇄');
  const snapshot=m.empty();m.commitFollowing(snapshot,[user('bob',{back:true}),user('eve',{back:false}),user('odd',{back:false,abnormal:true})],true,t);
  store['circle2:alice']=snapshot;onChange({'circle2:alice':{newValue:snapshot}},'local');await flush();
  get('未回关');get('账号异常');get('全部账号');await click('未回关');get('核对取关 ↗');
  assert(!shadow.all().some(n=>n.textContent==='忽略'||n.textContent==='恢复显示'||String(n.textContent).includes('滚动模式备用方案')));
  location=new URL('https://x.com/search?f=user&q=bird');tick();cells=[cell('newperson',false)];assert.equal(get('找新朋友').attrs['aria-pressed'],'true');assert.equal(shadow.all().find(n=>n.attrs['data-field']==='keyword').value,'bird');get('自动扫描');
  owner='bob';tick();await flush();assert(panel.hidden);await click('⇄');assert(!shadow.all().some(n=>n.textContent==='@eve'));assert.equal(store['circle2:alice'].out.length,3);
  // 去 X 搜索：新标签页地址带 xfmc=open
  global.window=global;let opened='';global.open=u=>{opened=u;};
  const form=shadow.all().find(n=>n.tag==='form'),kwInput=form.children.find(n=>n.tag==='input');kwInput.value='摄影';
  form.onsubmit({preventDefault(){}});assert.equal(opened,'https://x.com/search?f=user&xfmc=open&q='+encodeURIComponent('摄影'));await flush();
  assert.equal(store['circle2:bob'].keyword,'摄影');
  // 新页面加载后面板处于收起状态，带 xfmc=open 应自动展开找新朋友并清理参数
  let replaced=null;global.history={state:null,replaceState(s,t,u){replaced=u;location=new URL('https://x.com'+u);}};
  await click('×');assert(panel.hidden);
  location=new URL('https://x.com/search?f=user&xfmc=open&q='+encodeURIComponent('摄影'));tick();
  assert(!panel.hidden);assert.equal(get('找新朋友').attrs['aria-pressed'],'true');assert.equal(replaced,'/search?f=user&q='+encodeURIComponent('摄影'));
  delete global.history;delete global.open;delete global.window;
});
test('工具栏文字角标：开启显示品牌蓝「开」、关闭清空、快速连点、重启与旧设置',async()=>{
  const store={}, events={}, event=k=>({addListener:f=>events[k]=f});
  let text,title,color;
  const action={onClicked:event('click'),setBadgeText:v=>text=v.text,setBadgeBackgroundColor:v=>color=v.color,setTitle:v=>title=v.title};
  const local={get:async()=>store,set:async v=>{Object.assign(store,v);events.changed({xfmc_enabled:{}},'local');}};
  const runtime={onInstalled:event('install'),onStartup:event('startup')};
  require('node:vm').runInNewContext(fs.readFileSync(path.join(__dirname,'../toolbar.js'),'utf8'),{chrome:{action,runtime,storage:{local,onChanged:event('changed')}}});
  await flush();assert.equal(text,'开');assert.equal(color,'#1765db');
  await events.click();await flush();assert.equal(text,'');assert.equal(store.xfmc_enabled,false);assert.match(title,/点击开启/);
  await events.startup();assert.equal(text,'');await events.click();await flush();assert.equal(text,'开');assert.match(title,/点击关闭/);
  await Promise.all([events.click(),events.click()]);await flush();assert.equal(text,'开');
  store.xfmc_enabled={xfmc_enabled:false};await events.install();assert.equal(text,'');
  store.xfmc_enabled=true;events.changed({xfmc_enabled:{}},'local');await flush();assert.equal(text,'开');
});
test('自动扫描器：空列表安全退出、可被停止',async()=>{
  global.document={querySelectorAll:()=>[],documentElement:{scrollHeight:100}};
  global.window=global;global.scrollY=0;global.innerHeight=800;global.scrollTo=()=>{};global.postMessage=()=>{};
  require('../scanner.js');
  const progress=[];
  const result=await global.XScanner.scanDom('out',{self:'x',gap:1,onProgress:n=>progress.push(n)});
  assert.equal(result.users.length,0);assert(progress.length>0);
  assert.equal((await global.XScanner.scanDom('out',{gap:1,stopped:()=>true})).users.length,0);
  delete global.document;delete global.window;delete global.scrollTo;delete global.postMessage;
});
test('找新朋友定量扫描：达到配置人数立即停止并去重',async()=>{
  const oldDocument=global.document,oldWindow=global.window;
  const people=[cell('p1',false),cell('p2',false),cell('p2',false),cell('p3',false),cell('p4',false)];
  global.document={querySelectorAll:()=>people,documentElement:{scrollHeight:2000},scrollingElement:{scrollHeight:2000}};
  global.window=global;global.scrollY=0;global.innerHeight=800;global.scrollTo=()=>{};
  const r=await global.XScanner.scanPeople({limit:3,self:'alice',gap:1});
  assert.deepEqual(r.users.map(u=>u.id),['p1','p2','p3']);assert(r.complete);
  global.document=oldDocument;global.window=oldWindow;
});
test('完整 Following 快照直接生成互关、未回关与掉关历史',()=>{
  const s=m.empty(),a=t+5000;
  m.commitFollowing(s,[user('alice',{back:true}),user('bob',{back:false})],true,a);
  assert.deepEqual(m.classify(s,a+1).map(u=>u.status),['互关','未回关']);
  m.commitFollowing(s,[user('alice',{back:false}),user('bob',{back:false})],true,a+10);
  assert.deepEqual(s.history.map(u=>u.id),['alice']);
  m.commitFollowing(s,[user('alice',{back:true}),user('bob',{back:false})],true,a+20);
  assert.equal(s.history.length,0);
});
test('打包入口没有旧脚本和网页授权拦截',()=>{
  const manifest=load('manifest.json');assert.deepEqual(manifest.content_scripts[0].js,['bridge.js']);assert.equal(manifest.content_scripts[0].world,'MAIN');
  assert.equal(manifest.name,'X互关蓝助手');assert.equal(manifest.short_name,'X互关蓝助手');assert.match(manifest.action.default_title,/X互关蓝助手/);
  assert.deepEqual(manifest.content_scripts[1].js,['fallback.js','relations.js','scanner.js','panel.js']);assert(!manifest.web_accessible_resources);
  assert.equal(manifest.background.service_worker,'worker.js');assert(!manifest.background.scripts);assert.deepEqual(manifest.action.default_icon,manifest.icons);assert(!manifest.action.default_popup);
  assert(manifest.permissions.includes('tabs'));
  const src=fs.readFileSync(path.join(__dirname,'../panel.js'),'utf8');assert.match(src,/\[hidden\]\{display:none!important/);
  // 隔离世界不直接发网络请求；会话请求统一收口在 MAIN-world bridge。
  assert(!/XMLHttpRequest|postMessage/.test(src));
  assert(!/fetch\(/.test(src));
  const bridge=fs.readFileSync(path.join(__dirname,'../bridge.js'),'utf8');
  assert.match(bridge,/\/Following/);assert.match(bridge,/friendships\/\$\{action\}/);
  assert.match(bridge,/identity\|\|changed/);
  assert.match(bridge,/XMLHttpRequest\.prototype\.setRequestHeader/);
  assert.match(bridge,/res\.status===401&&!authRetried/);
  assert.match(bridge,/waitForFreshAuth/);
  assert.match(bridge,/discoverBearer/);
  const scanner=fs.readFileSync(path.join(__dirname,'../scanner.js'),'utf8');
  assert.match(scanner,/xfmcFriendTab/);assert.match(scanner,/scanPeople/);
  const fallback=fs.readFileSync(path.join(__dirname,'../fallback.js'),'utf8');
  assert.match(fallback,/confirmationSheetConfirm/);assert.match(fallback,/desired/);assert.match(fallback,/source/);
  const worker=fs.readFileSync(path.join(__dirname,'../worker.js'),'utf8');
  assert.match(worker,/tabs\.create/);assert.match(worker,/页面.*操作超时/);
});
