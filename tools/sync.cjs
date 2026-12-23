const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs');
require('../relations.js');require('../tracker.js');
const T=global.XTracker,person=n=>({id:'u'+n,uid:String(n),name:'User '+n}),raw=n=>({id:String(n),username:'u'+n}),page=(n,token)=>({meta:{result_count:1,next_token:token},data:[raw(n)]});
test('分页自动读取、重复游标及数量不一致保护',async()=>{
 const list=await T.list(async url=>url.includes('pagination_token=abc')?page(2):page(1,'abc'),'123','followers',2);
 assert.deepEqual(list.map(x=>x.id),['u1','u2']);
 await assert.rejects(T.list(async()=>page(1,'a'),'123','following',3),/游标/);
 await assert.rejects(T.list(async()=>page(1),'123','following',3),/数量/);
 await assert.rejects(T.list(async()=>({}),'123','following',0),/不完整/);
 assert.deepEqual(await T.list(async()=>({meta:{result_count:0}}),'123','following',0),[]);
});
test('72小时观察只计新增的单向关注，排除已关注我的人',()=>{
 const day=86400000,me={id:'5'},out=[1,2,3].map(person);
 let s=T.snapshot(null,me,[],[person(3)],1);
 s=T.snapshot(s,me,out,[person(3)],2);assert.equal(s.tracking.length,2);assert.equal(s.rate.total,0);
 s=T.snapshot(s,me,out,[person(1),person(3)],day);assert.equal(s.rate.total,0);
 s=T.snapshot(s,me,out,[person(1),person(2),person(3)],4*day);assert.deepEqual(s.rate,{total:2,back:1});
 assert.equal(T.snapshot(s,{id:'6'},out,[],5*day).history.length,0);
});
test('429 遵守平台返回的重置时间和 Retry-After',()=>{
 const err={status:429,headers:new Headers({'x-rate-limit-reset':'5000','retry-after':'2000'})};
 assert.throws(()=>T.check(err,1000),e=>e.until===5000000);
});
test('后台任务：拒绝未授权入口、禁用、冷却、翻页中断不覆盖、断开后停用、完整提交',async()=>{
 const events={},event=k=>({addListener:fn=>events[k]=fn});let requests=0,fail=true,alarms=0;
 const store={circleInterval:6,'auto2:alice':{marker:true}},session={circleAuth:{access:'fixture',expires:Date.now()+7200000}};
 const area=s=>({get:async()=>structuredClone(s),set:async v=>Object.assign(s,v)});
 const api={storage:{local:area(store),session:area(session),onChanged:event('storage')},alarms:{onAlarm:event('alarm'),create:async()=>alarms++,clear:async()=>alarms=0},runtime:{id:'fixture',getURL:s=>'extension://test/'+s,onStartup:event('start'),onMessage:event('run')}};
 const fetch=async(url,options)=>{requests++;assert.equal(options.credentials,'omit');assert.equal(options.method,undefined);
 if(url.includes('users/me'))return Response.json({data:{id:'8',username:'alice',public_metrics:{following_count:1,followers_count:2}}});
 if(url.includes('following?'))return Response.json(page(1));if(url.includes('pagination_token')){if(fail)throw Error('offline');return Response.json(page(2));}return Response.json(page(1,'next'))};
 vm.runInNewContext(fs.readFileSync(require.resolve('../sync.js'),'utf8'),{chrome:api,XTracker:T,AbortController,URLSearchParams,setTimeout,clearTimeout,fetch});
 const start=()=>new Promise(resolve=>events.run({type:'circleRun'},{id:'fixture',url:api.runtime.getURL('sync.html')},resolve));
 assert.equal(events.run({type:'circleRun'},{id:'fixture',url:'https://x.com/'},()=>{}),undefined);
 store.xfmc_enabled=false;await start();assert.equal(requests,0);store.xfmc_enabled=true;await start();assert(store['auto2:alice'].marker);assert.equal(requests,4);
 fail=false;await start();assert.equal(requests,4);store.circleInfo.until=0;await start();assert.equal(store['auto2:alice'].fans.length,2);assert.equal(store['auto2:alice'].baseline.length,1);
 delete session.circleAuth;store.circleInfo.until=0;await start();assert.equal(alarms,0);assert.equal(requests,8);
});
