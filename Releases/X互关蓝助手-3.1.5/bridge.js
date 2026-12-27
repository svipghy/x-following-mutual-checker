// MAIN-world bridge. Reuses X Web's authenticated GraphQL/session endpoints.
(() => {
  if (globalThis.__xfmcBridge) return;
  globalThis.__xfmcBridge = true;

  const IN = 'xfmc:isolate', OUT = 'xfmc:page';
  const FOLLOWING = /\/i\/api\/graphql\/([^/]+)\/Following(?:\?|$)/;
  const FALLBACK_QID = 'ath0FIohYC_c3Hj3SsxoCg';
  const BEARER = 'Bearer AAAAAAAAAAAAAAAAAAAAANRILgAAAAAAnNwIzUejRCOuH5E6I8xnZz4puTs%3D1Zv7ttfk8LF81IUq16cHjhLTvJu4FA33AGWWjCpTnA';
  const rawFetch = globalThis.fetch.bind(globalThis);
  let capturedBearer = '', template = '', running = null, authRevision = 0;

  const emit = (type, reqId, data = {}) => postMessage({source:OUT,type,reqId,...data}, location.origin);
  const cookie = name => (document.cookie.match(new RegExp('(?:^|;\\s*)'+name+'=([^;]+)'))||[])[1] || '';
  const headers = () => ({
    authorization: capturedBearer || BEARER,
    'x-csrf-token': cookie('ct0'),
    'x-twitter-auth-type': 'OAuth2Session',
    'x-twitter-active-user': 'yes',
    'x-twitter-client-language': document.documentElement.lang || 'zh-cn'
  });
  function authOf(h) {
    try {
      const v = h instanceof Headers ? h.get('authorization') : new Headers(h || {}).get('authorization');
      if (/^Bearer /i.test(v || '') && v!==capturedBearer) { capturedBearer = v; authRevision++; }
    } catch {}
  }
  globalThis.fetch = async function(input, init) {
    const url = typeof input === 'string' ? input : input?.url || String(input);
    authOf(init?.headers); if (input instanceof Request) authOf(input.headers);
    if (FOLLOWING.test(url)) template = url;
    return rawFetch(input, init);
  };
  // X currently uses both fetch and XMLHttpRequest. Missing the XHR path leaves
  // us on an old public bearer and makes scans fail with HTTP 401 on any page.
  const xhrOpen=XMLHttpRequest.prototype.open,xhrHeader=XMLHttpRequest.prototype.setRequestHeader,xhrSend=XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open=function(method,url){this.__xfmcUrl=String(url||'');return xhrOpen.apply(this,arguments);};
  XMLHttpRequest.prototype.setRequestHeader=function(name,value){
    if(String(name).toLowerCase()==='authorization')authOf({authorization:value});
    return xhrHeader.apply(this,arguments);
  };
  XMLHttpRequest.prototype.send=function(){
    if(FOLLOWING.test(this.__xfmcUrl||''))template=this.__xfmcUrl;
    return xhrSend.apply(this,arguments);
  };

  async function waitForFreshAuth(revision,ms=5000){
    const end=Date.now()+ms;
    while(Date.now()<end&&authRevision===revision)await new Promise(r=>setTimeout(r,100));
    return authRevision!==revision;
  }

  function walk(o, users) {
    if (!o || typeof o !== 'object') return;
    if (Array.isArray(o)) return o.forEach(x => walk(x, users));
    if (o.user_results?.result) users.push(o.user_results.result);
    for (const v of Object.values(o)) walk(v, users);
  }
  function cursor(o) {
    if (!o || typeof o !== 'object') return '';
    if (o.cursorType === 'Bottom' && o.value) return o.value;
    for (const v of Object.values(o)) { const c = cursor(v); if (c) return c; }
    return '';
  }
  function normalize(r) {
    if (r?.__typename === 'UserWithVisibilityResults') r = r.user;
    if (!r?.rest_id) return null;
    const legacy = r.legacy || {}, core = r.core || {}, relation = r.relationship_perspectives || {}, counts = r.relationship_counts || {};
    const id = String(core.screen_name || legacy.screen_name || '').toLowerCase();
    if (!/^[a-z0-9_]{1,15}$/.test(id)) return null;
    const followed = relation.followed_by ?? legacy.followed_by;
    return {
      uid:String(r.rest_id), id, name:String(core.name || legacy.name || id).slice(0,80),
      blue:!!r.is_blue_verified, verified:!!(r.is_blue_verified || r.verification?.verified_type || legacy.verified),
      back:followed == null ? null : !!followed, following:true,
      followers:Number.isFinite(counts.followers) ? counts.followers : (Number.isFinite(legacy.followers_count) ? legacy.followers_count : null),
      avatar:r.avatar?.image_url || legacy.profile_image_url_https || '',
      bio:String(r.profile_bio?.description || legacy.description || '').slice(0,200),
      abnormal:!!r.profile_metadata?.profile_interstitial_type
    };
  }
  async function queryId(fresh=false) {
    const fromTemplate = !fresh && template.match(FOLLOWING)?.[1];
    if (fromTemplate) return fromTemplate;
    const cached = !fresh && localStorage.getItem('xfmc_qid_following');
    if (cached) return cached;
    for (const src of [...document.scripts].map(s=>s.src).filter(s=>/client-web/.test(s))) {
      try {
        const text = await (await rawFetch(src)).text();
        const found = text.match(/queryId:"([^"]+)",operationName:"Following"/)?.[1];
        if (found) { localStorage.setItem('xfmc_qid_following',found); return found; }
      } catch {}
    }
    return FALLBACK_QID;
  }
  async function discoverBearer(){
    for(const src of [...document.scripts].map(s=>s.src).filter(s=>/client-web/.test(s))){
      try{
        const text=await (await rawFetch(src)).text();
        const found=text.match(/Bearer\s+(A{10,}[A-Za-z0-9%_-]{40,})/)?.[0];
        if(found&&found!==capturedBearer){capturedBearer=found;authRevision++;return true;}
      }catch{}
    }
    return false;
  }
  function features() {
    try { return JSON.parse(new URL(template,location.origin).searchParams.get('features') || '{}'); }
    catch { return {}; }
  }
  async function scan(reqId, viewerId, expected) {
    if (running) return emit('scanDone',reqId,{error:'已有扫描任务'});
    const task = running = {stop:false, controller:null};
    const map = new Map(), seen = new Set();
    let qid = await queryId(), next = '', page = 0, feat = features(), rediscovered = false, authRetried = false;
    try {
      while (!task.stop && page++ < 200) {
        const variables = {userId:String(viewerId),count:100,includePromotedContent:false};
        if (next) variables.cursor = next;
        const url = `${location.origin}/i/api/graphql/${qid}/Following?variables=${encodeURIComponent(JSON.stringify(variables))}&features=${encodeURIComponent(JSON.stringify(feat))}`;
        task.controller = new AbortController();
        const timer = setTimeout(()=>task.controller.abort(),20000);
        let res;
        try { res = await rawFetch(url,{credentials:'include',headers:headers(),signal:task.controller.signal}); }
        finally { clearTimeout(timer); }
        if (task.stop) break;
        if (res.status === 429) return emit('scanDone',reqId,{error:'X 限流，请稍后重试',status:429,users:[...map.values()]});
        if(res.status===401&&!authRetried){
          authRetried=true;
          const revision=authRevision;
          emit('progress',reqId,{count:map.size,total:expected||0,page,note:'正在同步 X 登录凭据…'});
          if(await discoverBearer()||await waitForFreshAuth(revision)) { page--; continue; }
          // Even without a newly observed request, retry once with the latest
          // captured token: an XHR may have raced the first request.
          page--;continue;
        }
        const data = await res.json().catch(()=>null);
        if (!res.ok || !data?.data) {
          const message=data?.errors?.[0]?.message||'';
          const missing=message.match(/cannot be null:\s*(.+)$/i);
          if(missing && page<4){
            missing[1].split(',').map(x=>x.trim()).filter(Boolean).forEach(k=>feat[k]=true);
            continue;
          }
          if (!rediscovered && (res.status===400 || res.status===404)) {
            rediscovered=true; localStorage.removeItem('xfmc_qid_following'); qid=await queryId(true); continue;
          }
          return emit('scanDone',reqId,{error:`快速扫描失败（HTTP ${res.status}）`,needFallback:true,users:[...map.values()]});
        }
        const raw=[]; walk(data,raw);
        for (const x of raw) { const u=normalize(x); if(u && u.uid!==String(viewerId)) map.set(u.uid,u); }
        emit('progress',reqId,{count:map.size,total:expected||0,page});
        const c=cursor(data);
        if (!raw.length || !c || c===next || seen.has(c)) return emit('scanDone',reqId,{users:[...map.values()],complete:true,mode:'fast'});
        seen.add(c); next=c;
      }
      emit('scanDone',reqId,{users:[...map.values()],complete:false,aborted:task.stop,mode:'fast'});
    } catch (e) {
      emit('scanDone',reqId,{error:e.name==='AbortError'?(task.stop?'扫描已停止':'扫描超时'):String(e.message||e),needFallback:!task.stop,users:[...map.values()]});
    } finally { if (running===task) running=null; }
  }
  async function friendship(reqId, action, user) {
    if (!['create','destroy'].includes(action)) return emit('friendDone',reqId,{error:'无效操作'});
    try {
      const body = new URLSearchParams(user.uid ? {user_id:user.uid} : {screen_name:user.id});
      const res = await rawFetch(`${location.origin}/i/api/1.1/friendships/${action}.json`,{method:'POST',credentials:'include',headers:{...headers(),'content-type':'application/x-www-form-urlencoded'},body});
      const json=await res.json().catch(()=>null), msg=json?.errors?.[0]?.message;
      const identity=json?.id_str||json?.screen_name;
      const changed=action==='destroy'?json?.following===false:json?.following===true;
      emit('friendDone',reqId,res.ok&&!msg&&(identity||changed)?{ok:true,user:json}:{error:msg||(!json?'X 返回了空响应':`HTTP ${res.status}`),status:res.status});
    } catch(e) { emit('friendDone',reqId,{error:String(e.message||e)}); }
  }
  addEventListener('message',e=>{
    const d=e.data;if(e.source!==globalThis||!d||d.source!==IN)return;
    if(d.type==='scan')scan(d.reqId,d.viewerId,d.expected);
    if(d.type==='stop'&&running){running.stop=true;running.controller?.abort();}
    if(d.type==='friend')friendship(d.reqId,d.action,d.user||{});
  });
})();
