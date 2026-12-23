(() => {
  const api=globalThis.browser||chrome,{local,session}=api.storage;
  const alarm='circle-read', tracker=globalThis.XTracker;
  let running=false, controller;
  const enabled=v=>(v?.xfmc_enabled??v)!==false;
  const save=info=>local.set({circleInfo:info});
  async function request(path,opts){
    const timer=setTimeout(()=>controller.abort(),22000);
    try{
      const res=await fetch('https://api.x.com/2/'+path,{...opts,credentials:'omit',redirect:'error',signal:controller.signal});
      tracker.check(res);const data=await res.json();
      if(data.errors?.length)throw Error('X 返回部分数据');return data;
    }finally{clearTimeout(timer);}
  }
  async function run(){
    if(running)return;
    running=true;controller=new AbortController();
    let info={};
    try{
      const {circleInfo={},circleInterval,xfmc_enabled}=await local.get(['circleInfo','circleInterval','xfmc_enabled']);
      info=circleInfo;
      if(!enabled(xfmc_enabled)||!circleInterval||Date.now()<info.until)return;
      let {circleAuth:a}=await session.get('circleAuth');
      if(!a){await api.alarms.clear(alarm);return save({...info,message:'请重新连接 X'});}
      const started=Date.now();
      info={...info,message:'读取中…',until:started+15*60000};await save(info);
      if(a.expires<started+60000){
        if(!a.refresh)throw Error('授权过期，请重新连接');
        const result=await request('oauth2/token',{method:'POST',body:new URLSearchParams({client_id:a.client,grant_type:'refresh_token',refresh_token:a.refresh})});
        if(!result.access_token||!(result.expires_in>0))throw Error('请重新连接 X');
        if(controller.signal.aborted||(await session.get('circleAuth')).circleAuth?.access!==a.access)throw Error('授权已变更');
        a={...a,access:result.access_token,refresh:result.refresh_token||a.refresh,expires:Date.now()+result.expires_in*1000};
        await session.set({circleAuth:a});
      }
      const read=path=>request(path,{headers:{Authorization:'Bearer '+a.access}});
      const {data:me}=await read('users/me?user.fields=public_metrics');
      if(!/^\d+$/.test(me?.id)||!/^\w{1,15}$/.test(me.username)||!me.public_metrics)throw Error('未识别授权账号');
      const owner=me.username.toLowerCase(),key='auto2:'+owner;
      const out=await tracker.list(read,me.id,'following',me.public_metrics.following_count);
      const fans=await tracker.list(read,me.id,'followers',me.public_metrics.followers_count);
      const prior=(await local.get(key))[key];
      const snapshot=tracker.snapshot(prior,me,out,fans,Date.now());
      const prefs=await local.get(['xfmc_enabled','circleInterval']);
      if((await session.get('circleAuth')).circleAuth?.access!==a.access||controller.signal.aborted||!enabled(prefs.xfmc_enabled)||!prefs.circleInterval)throw Error('同步已取消');
      await local.set({[key]:snapshot,circleInfo:{owner,at:snapshot.paired,until:info.until,message:`关注 ${out.length} · 粉丝 ${fans.length} · 互关 ${snapshot.baseline.length}`}});
    }catch(e){
      await save({...info,until:Math.max(info.until||0,e.until||0),message:e.name==='AbortError'?'读取已取消或超时':e.message});
    }finally{running=false;controller=null;}
  }
  async function schedule(){
    const {circleInterval,xfmc_enabled}=await local.get(['circleInterval','xfmc_enabled']);
    if(!enabled(xfmc_enabled)||![6,12,24].includes(circleInterval)||!(await session.get('circleAuth')).circleAuth){
      controller?.abort();await api.alarms.clear(alarm);return;
    }
    await api.alarms.create(alarm,{periodInMinutes:circleInterval*60});
  }
  api.alarms.onAlarm.addListener(a=>{if(a.name===alarm)run();});
  api.runtime.onStartup.addListener(schedule);
  api.storage.onChanged.addListener((c,area)=>{
    if(area==='local'&&(c.circleInterval||c.xfmc_enabled))schedule();
    if(area==='session'&&c.circleAuth&&!c.circleAuth.newValue)schedule();
  });
  api.runtime.onMessage.addListener((m,sender,reply)=>{
    if(sender.id!==api.runtime.id)return;
    if(m?.type==='circleOptions'){api.runtime.openOptionsPage();return;}
    if(sender.url!==api.runtime.getURL('sync.html')||m?.type!=='circleRun')return;
    schedule().then(run).then(()=>reply(true),()=>reply(false));return true;
  });
})();
