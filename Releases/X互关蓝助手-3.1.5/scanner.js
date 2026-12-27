// Isolated-world client for the MAIN-world X bridge, plus DOM fallback.
(() => {
  const IN='xfmc:isolate',OUT='xfmc:page',pending=new Map();let seq=0;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  globalThis.addEventListener?.('message',e=>{
    const d=e.data;if(e.source!==globalThis||!d||d.source!==OUT)return;
    const p=pending.get(d.reqId);if(!p)return;
    if(d.type==='progress')p.progress?.(d);
    else {pending.delete(d.reqId);clearTimeout(p.timer);p.resolve(d);}
  });
  function call(type,data={},timeout=10*60000,progress){
    return new Promise(resolve=>{
      const reqId=++seq,timer=setTimeout(()=>{pending.delete(reqId);resolve({error:'操作超时'});},timeout);
      pending.set(reqId,{resolve,timer,progress});globalThis.postMessage({source:IN,type,reqId,...data},location.origin);
    });
  }
  async function scanFollowing(opts={}){
    return call('scan',{viewerId:opts.viewerId,expected:opts.expected},10*60000,opts.onProgress);
  }
  function stop(){globalThis.postMessage({source:IN,type:'stop'},location.origin);}
  async function friend(action,user){
    const direct=await call('friend',{action,user},30000);
    if(direct.ok||direct.status===429)return direct;
    try{
      const fallback=await (globalThis.browser||chrome).runtime.sendMessage({type:'xfmcFriendTab',action,user,origin:location.origin});
      return fallback?.ok?fallback:{...direct,error:`接口：${direct.error||'失败'}；页面：${fallback?.error||'失败'}`};
    }catch(e){return {...direct,error:`接口：${direct.error||'失败'}；页面：${String(e.message||e)}`};}
  }
  async function scanDom(side='out',opts={}){
    const seen=new Map();let last=-1,idle=0;const deadline=Date.now()+(opts.timeout||10*60000),gap=opts.gap??650;
    while(Date.now()<deadline&&!opts.stopped?.()){
      for(const cell of document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="UserCell"]')){
        if(cell.closest('aside,[data-testid="sidebarColumn"]'))continue;
        const u=globalThis.XRelations.readCell(cell,side);if(u&&u.id!==opts.self)seen.set(u.id,u);
      }
      const doc=document.scrollingElement||document.documentElement,near=scrollY+innerHeight>=doc.scrollHeight-90;
      scrollTo(0,doc.scrollHeight);opts.onProgress?.({count:seen.size,total:opts.expected||0,mode:'dom'});
      idle=seen.size===last?idle+1:0;last=seen.size;if(near&&idle>=4)break;await sleep(gap);
    }
    return {users:[...seen.values()],complete:!opts.stopped?.(),aborted:!!opts.stopped?.(),mode:'dom'};
  }
  async function scanPeople(opts={}){
    const target=Math.max(1,Math.min(200,Number(opts.limit)||15)),seen=new Map();
    let last=-1,idle=0;const deadline=Date.now()+(opts.timeout||5*60000),gap=opts.gap??700;
    while(Date.now()<deadline&&!opts.stopped?.()&&seen.size<target){
      for(const cell of document.querySelectorAll('[data-testid="primaryColumn"] [data-testid="UserCell"]')){
        if(cell.closest('aside,[data-testid="sidebarColumn"]'))continue;
        const u=globalThis.XRelations.readCell(cell,'pool');
        if(u&&u.id!==opts.self&&!u.following&&(!opts.blueOnly||u.blue))seen.set(u.id,u);
        if(seen.size>=target)break;
      }
      opts.onProgress?.({count:Math.min(seen.size,target),total:target,mode:'people'});
      if(seen.size>=target)break;
      const doc=document.scrollingElement||document.documentElement,near=scrollY+innerHeight>=doc.scrollHeight-90;
      scrollTo(0,Math.min(doc.scrollHeight,scrollY+Math.max(700,innerHeight*.85)));
      idle=seen.size===last?idle+1:0;last=seen.size;if(near&&idle>=4)break;await sleep(gap);
    }
    return {users:[...seen.values()].slice(0,target),complete:seen.size>=target,aborted:!!opts.stopped?.(),mode:'people'};
  }
  globalThis.XScanner={scanFollowing,scanDom,scan:scanDom,scanPeople,stop,friend};
})();
