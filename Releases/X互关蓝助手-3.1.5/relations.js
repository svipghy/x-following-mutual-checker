(() => {
  const valid = s => typeof s === 'string' && /^[a-z0-9_]{1,15}$/i.test(s);
  const handle = path => {
    const s = path?.match(/^(?:https:\/\/(?:www\.)?(?:x|twitter)\.com)?\/([a-z0-9_]{1,15})\/?(?:[?#].*)?$/i)?.[1];
    return s?.toLowerCase();
  };
  function readCell(cell, side) {
    const links = [...cell.querySelectorAll('a[href]')];
    const lines = (cell.innerText || cell.textContent || '').split('\n').map(x => x.trim()).filter(Boolean);
    const ids = new Set(links.map(a => handle(a.getAttribute('href'))).filter(Boolean));
    const id = lines.map(l => l.match(/^@([a-z0-9_]{1,15})(?![a-z0-9_])/i)?.[1]?.toLowerCase()).find(x => ids.has(x));
    if (!id) return null;
    const actions = [...cell.querySelectorAll('[data-testid]')].map(b => b.dataset.testid);
    const uid = actions.map(x=>String(x||'').match(/^(\d+)-(?:un)?follow$/)?.[1]).find(Boolean);
    const following = actions.some(x => /^\d+-unfollow$/.test(x));
    const notFollowing = actions.some(x => /^\d+-follow$/.test(x));
    if (side === 'out' && !following) return null;
    const badge = links.filter(a => handle(a.getAttribute('href')) === id)
      .map(a => a.querySelector('[data-testid="icon-verified"]')).find(Boolean) || cell.querySelector('[data-testid="icon-verified"]');
    const blue = !!badge && (/blue verified|蓝色认证|藍色認證/i.test(badge.getAttribute('aria-label') || '') ||
      /rgb\((29, 155, 240|26, 140, 216|0, 149, 246)\)/.test(getComputedStyle(badge).color));
    return {uid, id, name: lines[0].slice(0,80), blue, verified: !!badge,
      back: !!cell.querySelector('[data-testid="userFollowIndicator"]'),
      following, notFollowing: notFollowing && !following,
      abnormal: !!cell.querySelector('[data-testid="UserUnavailable"], [data-testid="UserSuspended"]')};
  }
  function empty() { return {out:[], fans:[], pool:[], ignore:[], history:[], baseline:[], times:{}, full:{}}; }
  // Only compare two reviewed snapshots; missing UI labels never count as negative evidence.
  function commit(s, side, rows, full, now) {
    if (!rows.length || !rows.every(u => valid(u.id))) throw Error('未读取到有效账号');
    const result = new Map(rows.map(u => [u.id,u]));
    if (!full && side !== 'pool') {
      for (const old of s[side]) if (!result.has(old.id)) result.set(old.id,{...old,unseen:true});
    }
    s[side] = [...result.values()];
    s.times[side] = now;
    s.full[side] = full;
    if (side === 'pool' || !full || !s.full.out || !s.full.fans || Math.abs(s.times.out-s.times.fans)>3600000) return;
    if (Math.min(s.times.out,s.times.fans) <= (s.paired || 0)) return;
    const fans = new Map(s.fans.map(u => [u.id,u]));
    const prev = new Set(s.baseline);
    const next = s.out.filter(u => {
      const fan = fans.get(u.id);
      return fan && !fan.notFollowing && !fan.abnormal && !u.abnormal;
    }).map(u => u.id);
    const lost = s.out.filter(u => prev.has(u.id) && !fans.has(u.id) && !u.back && !u.abnormal);
    s.history = [...lost.map(u => ({...u, at:now})), ...s.history].slice(0,500);
    s.baseline = next;
    s.paired = now;
  }
  // X Web Following GraphQL already carries followed_by. One complete list is
  // therefore enough to build both sides required by the existing classifier.
  function commitFollowing(s, rows, full, now) {
    if (!rows.length || !rows.every(u => valid(u.id))) throw Error('未读取到有效账号');
    const previous = new Set(s.baseline || []), current = new Map(rows.map(u => [u.id,u]));
    if (!full) for (const old of s.out) if (!current.has(old.id)) current.set(old.id,{...old,unseen:true});
    s.out=[...current.values()];
    s.fans=s.out.filter(u=>u.back===true).map(u=>({...u,following:true,notFollowing:false}));
    s.times={...s.times,out:now,fans:now};s.full={...s.full,out:full,fans:full};
    if (!full) return;
    const mutual=new Set(s.fans.map(u=>u.id));
    const lost=s.out.filter(u=>previous.has(u.id)&&u.back===false&&!u.abnormal);
    const oldHistory=new Map((s.history||[]).map(u=>[u.id,u]));
    for(const u of lost)if(!oldHistory.has(u.id))oldHistory.set(u.id,{...u,at:now});
    for(const id of mutual)oldHistory.delete(id);
    s.history=[...oldHistory.values()].sort((a,b)=>(b.at||0)-(a.at||0)).slice(0,500);
    s.baseline=[...mutual];s.paired=now;
  }
  function classify(s, now) {
    const out = new Map(s.out.map(u => [u.id,u]));
    const fans = new Map(s.fans.map(u => [u.id,u]));
    const ignored = new Set(s.ignore);
    const fresh = side => now >= s.times[side] && now - s.times[side] < 86400000;
    const paired = !!s.paired && fresh('out') && fresh('fans') && s.paired === Math.max(s.times.out,s.times.fans) && s.full.out && s.full.fans;
    const list = [];
    for (const id of new Set([...out.keys(),...fans.keys()])) {
      const a = out.get(id), b = fans.get(id), u = a || b;
      let status = '待核实';
      if (a?.unseen || b?.unseen) status = '待核实';
      else if (a?.abnormal || b?.abnormal) status = '异常';
      else if (a && b && b.notFollowing) status = '待核实';
      else if (a && fresh('out') && (a.back || (b && fresh('fans') && Math.abs(s.times.out-s.times.fans)<=3600000))) status = '互关';
      else if (b && fresh('fans') && b.following) status = '互关';
      else if (!a && b && fresh('fans') && (b.notFollowing || paired)) status = '待回关';
      else if (a && !b && paired) status = '未回关';
      list.push({...u, blue:!!(a?.blue || b?.blue), status, ignored:ignored.has(id)});
    }
    return list;
  }
  globalThis.XRelations = {empty,commit,commitFollowing,classify,handle,readCell};
})();
