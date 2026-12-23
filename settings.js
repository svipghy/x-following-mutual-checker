(() => {
  const api=globalThis.browser||chrome,{local,session}=api.storage;
  const $=id=>document.getElementById(id);
  const callback=api.identity.getRedirectURL('xcallback');
  $('redirect').value=callback;$('redirect').onclick=()=>$('redirect').select();
  const encode=bytes=>btoa(String.fromCharCode(...bytes)).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
  const random=()=>encode(crypto.getRandomValues(new Uint8Array(32)));
  let busy=false, connected=false, enabled=true, until=0;
  async function connect(){
    const client=$('client').value.trim();
    if(!/^[a-zA-Z0-9._~-]{4,256}$/.test(client))throw Error('请填写公开客户端的 Client ID');
    const verifier=random(),state=random();
    const challenge=encode(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier))));
    const params=new URLSearchParams({client_id:client,response_type:'code',redirect_uri:callback,state,code_challenge:challenge,code_challenge_method:'S256',scope:'tweet.read users.read follows.read offline.access'});
    const result=await api.identity.launchWebAuthFlow({interactive:true,url:'https://x.com/i/oauth2/authorize?'+params});
    if(!result)throw Error('授权已取消');
    const uri=new URL(result),code=uri.searchParams.get('code');
    if(uri.origin+uri.pathname!==callback||uri.searchParams.get('state')!==state||!code)throw Error('授权未完成，未保存登录信息');
    const response=await fetch('https://api.x.com/2/oauth2/token',{method:'POST',credentials:'omit',redirect:'error',body:new URLSearchParams({code,client_id:client,grant_type:'authorization_code',redirect_uri:callback,code_verifier:verifier})});
    if(!response.ok)throw Error(`授权失败 HTTP ${response.status}，请检查回调地址和公开客户端类型`);
    const data=await response.json();
    if(!data.access_token||!(data.expires_in>0))throw Error('X 授权响应不完整');
    await session.set({circleAuth:{client,access:data.access_token,refresh:data.refresh_token,expires:Date.now()+1000*data.expires_in}});
    await local.set({circleClient:client,circleInterval:Number($('interval').value)});
    await scan();
  }
  async function scan(){if(!await api.runtime.sendMessage({type:'circleRun'}))throw Error('后台同步未启动');}
  async function disconnect(){await local.set({circleInterval:0});await session.remove('circleAuth');}
  function paint(){
    const wait=Date.now()<until;
    $('cool').textContent=wait?'最早可再次扫描：'+new Date(until).toLocaleString():'';
    $('scan').disabled=busy||wait||!enabled||!connected;
    $('connect').disabled=busy||connected||!enabled;
    $('disconnect').disabled=busy||!connected;
    $('client').disabled=busy||connected;
  }
  async function refresh(initial=false){
    const {circleInfo:i={},circleInterval,circleClient,xfmc_enabled:v}=await local.get(['circleInfo','circleInterval','circleClient','xfmc_enabled']);
    if(initial){$('client').value=circleClient||'';$('interval').value=String(circleInterval||12);}
    connected=!!(await session.get('circleAuth')).circleAuth;
    enabled=(v?.xfmc_enabled??v)!==false;until=i.until||0;
    $('status').textContent=!enabled?'已暂停，请点击工具栏图标开启':!connected?'未连接 X':[i.owner?'@'+i.owner:'',i.message||'等待首次读取',i.at?'上次成功：'+new Date(i.at).toLocaleString():''].filter(Boolean).join(' · ');
    paint();
  }
  for(const [id,fn] of Object.entries({connect,scan,disconnect}))$(id).onclick=async()=>{
    busy=true;paint();$('error').textContent='';
    try{await fn();}catch(e){$('error').textContent=e.message;}finally{busy=false;await refresh();}
  };
  $('interval').onchange=()=>{if(connected)local.set({circleInterval:Number($('interval').value)});};
  api.storage.onChanged.addListener(()=>refresh());setInterval(paint,1000);refresh(true);
})();
