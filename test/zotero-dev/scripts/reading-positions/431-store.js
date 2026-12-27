(async()=>{
  const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={},f=state.fixture;
  try{
    s.check(s.issue===431 && !s.reader() && s.gap?.n>0 && !s.get('webdav.enabled') && await s.quiet(),'closed and drained');
    const rows=(await s.tables()).positions,row=rows[0];
    s.check(rows.length===1 && row.key===f.key && row.libraryID===f.lib,'fixture row');
    o.captured=JSON.parse(row.pos);o.ts=row.ts;o.incoming=row.incoming;
    s.check(row.pos===JSON.stringify(s.gap.captured),'close capture');
    if(params.seed===true) {
      s.check(!s.unbind && s.resumed==='captured','legacy seed gate');
      await s.dbUse(db=>db.queryAsync('UPDATE positions SET pos=? WHERE libraryID=? AND key=?',
        [JSON.stringify(s.gap.legacy),f.lib,f.key]));
      const next=(await s.tables()).positions[0];
      o.seeded=JSON.parse(next.pos);o.tsSame=next.ts===row.ts;
      s.check(JSON.stringify(next)===JSON.stringify({...row,pos:JSON.stringify(s.gap.legacy)}),'seed changed other columns');
    }
    o.ok=true;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
