(() => {
  const day=86400000;
  function check(response,now=Date.now()){
    if(response.ok)return;
    const code=response.status;
    const err=Error(code===429?'X 限流，等待配额重置':code===401?'授权已失效，请重新连接':code===402||code===403?'检查 X API 权限和余额':`X API 返回 ${code}`);
    if(code===429){
      const retry=response.headers.get('retry-after'), reset=Number(response.headers.get('x-rate-limit-reset'))*1000;
      const after=retry && (/^\d+$/.test(retry)?now+Number(retry)*1000:Date.parse(retry));
      err.until=Math.max(now+15*60000,after||0,reset||0);
    }
    throw err;
  }
  async function list(read,id,side,expected){
    const users=new Map(),seen=new Set();let cursor;
    for(let page=0;page<100;page++){
      const params=new URLSearchParams({max_results:'1000','user.fields':'verified,verified_type'});
      if(cursor)params.set('pagination_token',cursor);
      const {data=[],meta,errors}=await read(`users/${id}/${side}?${params}`);
      if(errors?.length || !Array.isArray(data) || meta?.result_count!==data.length)throw Error('名单页不完整');
      for(const u of data){
        if(!/^\d+$/.test(u.id)||typeof u.id!=='string'||!/^\w{1,15}$/.test(u.username))throw Error('账号数据缺失');
        users.set(u.id,{uid:u.id,id:u.username.toLowerCase(),name:String(u.name||u.username).slice(0,80),verified:!!u.verified,blue:u.verified_type==='blue'});
      }
      cursor=meta.next_token;
      if(!cursor){
        if(expected!==users.size || new Set([...users.values()].map(u=>u.id)).size!==users.size)throw Error('名单数量与 X 统计不符，本次未更新');
        return [...users.values()];
      }
      if(seen.has(cursor)||typeof cursor!=='string')throw Error('分页游标重复或无效');
      seen.add(cursor);
    }
    throw Error('单侧超过 100 页，停止读取');
  }
  function snapshot(previous,me,out,fans,now){
    const s=globalThis.XRelations.empty(), last=previous?.ownerId===me.id?previous:null;
    const byUid=new Map(fans.map(u=>[u.uid,u.id])), names=new Map(fans.map(u=>[u.id,u.uid]));
    if(out.some(u=>(byUid.has(u.uid)&&byUid.get(u.uid)!==u.id)||(names.has(u.id)&&names.get(u.id)!==u.uid)))throw Error('扫描期间用户名有变化');
    s.ownerId=me.id;s.out=out;s.fans=fans;s.full={out:true,fans:true};s.paired=now;s.times={out:now,fans:now};
    const oldFans=new Set(last?.fans.map(u=>u.uid)),oldOut=new Set(last?.out.map(u=>u.uid));
    const changes=[], tracking=new Map((last?.tracking||[]).filter(x=>now-x.at<30*day).map(x=>[x.uid,x]));
    for(const u of out){
      const mutual=byUid.has(u.uid);
      if(mutual)s.baseline.push(u.id);
      if(last&&oldOut.has(u.uid)&&oldFans.has(u.uid)&&!mutual)changes.push({...u,at:now});
      if(last&&!oldOut.has(u.uid)&&!mutual&&!oldFans.has(u.uid)&&!tracking.has(u.uid))tracking.set(u.uid,{uid:u.uid,at:now});
      const record=tracking.get(u.uid);
      if(record&&mutual&&!record.backAt)record.backAt=now;
      if(record&&!mutual&&!record.backAt)u.waitSince=record.at;
    }
    s.history=[...changes,...(last?.history||[])].slice(0,500);
    s.tracking=[...tracking.values()];
    const mature=s.tracking.filter(x=>now-x.at>=3*day);
    s.rate={total:mature.length,back:mature.filter(x=>x.backAt && x.backAt-x.at<=3*day).length};
    return s;
  }
  globalThis.XTracker={check,list,snapshot};
})();
