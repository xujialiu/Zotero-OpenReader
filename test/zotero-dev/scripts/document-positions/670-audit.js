// Without an authorized reinstall, report any live cache separately from SQLite.
(async()=>{
  const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase;
  let o={};
  try {
    if(s?.erased){
      const source=await IOUtils.readUTF8(PathUtils.join(params.root,'test','zotero-dev','scripts','_shared','positions-audit.js'));
      const rows=(await s.diag('position')).database.rows;
      o=JSON.parse(await (0,eval)(source));
      o.rows=rows;
    }
  } finally {
    o.hostPrefs=state.restore670();
  }
  o.ok=!!o.ok && o.hostPrefs && o.rows===0;
  return JSON.stringify(o);
})()
