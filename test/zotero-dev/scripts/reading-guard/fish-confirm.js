(async()=>{
  const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
  const {writes,check,wait,get,set,pause}=s,n='fish.apiKey',d=s.win.document;
  const by=id=>d.getElementById('ztts-'+id),box=by('fish-api-key');
  const retained=p=>p[0][0]===false && p[0][1]===false && p[1].every(Boolean);
  try{
    o.stage='confirm';
    check(s.safe() && !writes.length && (await s.player()).flat().every(Boolean),'paused pair');
    const dialog=await s.ask();
    check(!writes.length,'early write');
    dialog.querySelectorAll('button')[0].click();
    await wait(()=>writes.length);await pause(400);
    o.atWrite=await writes[0];o.count=writes.length;o.players=await s.player();
    o.empty=box.value==='' && get(n)==='';
    o.tabs=s.fixtures.filter(f=>Zotero.Reader._readers.includes(f.r)).length;
    check(o.count===1 && o.empty && o.tabs===2 && retained(o.atWrite) && retained(o.players) && !by('notice'),'order');
    o.stage='external';
    const next=s.dummy();set(n,next);await pause(300);
    o.followed=box.value===next && get(n)===next;o.external=writes.length;
    check(o.followed && o.external===2,'mirror');
    let notices=0;
    const watch=new s.win.MutationObserver(rows=>{
      for(const row of rows)for(const node of row.addedNodes)
        if(node.id==='ztts-notice'||node.querySelector?.('#ztts-notice'))notices++;
    });
    watch.observe(d,{childList:true,subtree:true});
    try{s.clear();await pause(450);}finally{watch.disconnect();}
    o.more=writes.length-o.external;o.notices=notices;
    o.cleared=box.value==='' && get(n)==='';
    check(o.more===1 && o.cleared && !notices && !by('notice') && retained(await s.player()),'public only');
    o.stage='enable';
    set(n,s.dummy());await pause(300);
    const enable=by('enable-fish');
    check(enable && !enable.disabled && s.safe(),'enable control');
    enable.click();
    await wait(()=>get('fish.enabled') || by('notice'));await pause(400);
    o.enabled=get('fish.enabled');o.input=box.disabled;o.eye=box.nextElementSibling?.disabled;
    o.masked=s.masked();o.final=await s.player();
    o.ok=o.enabled && o.input && o.eye && o.masked && retained(o.final) && s.safe() && !by('notice');
  }catch(e){o.failure=e.name;o.line=e.lineNumber;}
  o.hits=s.hits;o.native=s.nativeLists;o.bad=s.bad;o.http=s.httpBlocked||0;
  return JSON.stringify(o);
})()
