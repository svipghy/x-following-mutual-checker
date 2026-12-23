importScripts('toolbar.js');

const api=globalThis.browser||chrome;
api.runtime.onMessage.addListener((message,sender,reply)=>{
  if(sender.id!==api.runtime.id||message?.type!=='xfmcFriendTab')return;
  friendViaTab(message).then(reply,err=>reply({ok:false,error:String(err.message||err)}));
  return true;
});
async function friendViaTab({action,user,origin}){
  if(!['create','destroy'].includes(action))return {ok:false,error:'无效关注操作'};
  const uid=String(user?.uid||'');
  const handle=String(user?.id||'');
  if(!/^\d+$/.test(uid)||!/^\w{1,15}$/.test(handle))return {ok:false,error:'缺少账号数字 ID，请重新快速扫描后再试'};
  const key=`xfmc_tab_${action}_${uid}`;
  await api.storage.local.remove(key);
  const base=/^https:\/\/(x|twitter)\.com$/.test(origin||'')?origin:'https://x.com';
  const tab=await api.tabs.create({url:`${base}/${encodeURIComponent(handle)}?xfmc_action=${action}&xfmc_user=${uid}`,active:false});
  const result=await new Promise(resolve=>{
    let settled=false;
    const done=value=>{if(settled)return;settled=true;clearTimeout(timer);api.storage.onChanged.removeListener(changed);resolve(value);};
    const changed=(changes,area)=>{if(area==='local'&&changes[key]?.newValue)done(changes[key].newValue);};
    const timer=setTimeout(()=>done({ok:false,error:`页面${action==='destroy'?'取关':'关注'}操作超时`}),40000);
    api.storage.onChanged.addListener(changed);
  });
  try{await api.tabs.remove(tab.id);}catch{}
  await api.storage.local.remove(key);
  return result;
}
