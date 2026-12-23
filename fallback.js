// Interface fallback: in a background profile tab, click X's own follow/unfollow UI.
(() => {
  const params=new URLSearchParams(location.search),action=params.get('xfmc_action')||'destroy',uid=params.get('xfmc_user');
  if(!uid||!/^[0-9]+$/.test(uid))return;
  if(!['create','destroy'].includes(action))return;
  const api=globalThis.browser||chrome,key=`xfmc_tab_${action}_${uid}`;
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function wait(selector,timeout){
    const end=Date.now()+timeout;
    while(Date.now()<end){const node=document.querySelector(selector);if(node)return node;await sleep(250);}
    return null;
  }
  async function run(){
    let result;
    try{
      const desired=action==='destroy'?'follow':'unfollow',source=action==='destroy'?'unfollow':'follow';
      const button=await wait(`[data-testid="${uid}-${source}"]`,15000);
      if(!button){
        result=document.querySelector(`[data-testid="${uid}-${desired}"]`)?{ok:true,note:action==='destroy'?'已经不在关注':'已经关注'}:{ok:false,error:`页面中找不到${action==='destroy'?'正在关注':'关注'}按钮`};
      }else{
        button.click();
        if(action==='destroy'){
          const confirm=await wait('[data-testid="confirmationSheetConfirm"]',5000);
          if(!confirm)throw Error('没有出现取关确认框');
          confirm.click();
        }
        const done=await wait(`[data-testid="${uid}-${desired}"]`,10000);
        result=done?{ok:true,via:'page'}:{ok:false,error:`点击后没有变成${action==='destroy'?'关注':'正在关注'}`};
      }
    }catch(e){result={ok:false,error:String(e.message||e)};}
    await api.storage.local.set({[key]:result});
  }
  run();
})();
