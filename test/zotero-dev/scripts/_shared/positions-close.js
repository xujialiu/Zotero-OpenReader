(async()=>{
  const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={};
  try{
    s.check(s.safe() && !s.hooks.length,'close gate');
    await s.suspend();await s.close();
    o.closed=!s.reader();o.idle=await s.quiet();o.folder=(await s.diag('positionSync')).folder;
    if(params.reinstall===true) s.unbind();
    o.bound=!!s.unbind;
    o.ok=o.closed && o.idle && !o.folder && (o.bound!==(params.reinstall===true));
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
