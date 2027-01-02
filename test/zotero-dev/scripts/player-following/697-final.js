// Run after the shared audit, before reset. Sync diagnostics generate a machine ID.
(async()=>{
 const s=Zotero.ZoteroTTSRun.state.highlightCase, o={}
 try{
  const n='webdav.machineId'
  s.check(s.erased&&!s.restoreHTTP&&s.debug===Zotero.Debug.storing,'audit required')
  o.items=await Zotero.DB.valueQueryAsync('SELECT COUNT(*) FROM items')
  o.rows=(await s.diag('position')).database.rows
  o.folder=(await s.diag('positionSync')).folder
  o.quiet=await s.quiet()
  s.check(!o.folder&&o.quiet&&!s.get('webdav.url'),'isolation')
  o.created=!s.before[n].user&&s.read(n).user
  if(o.created)Services.prefs.clearUserPref(s.full(n))
  await s.pause(900)
  o.different=Object.keys(s.before).filter(k=>JSON.stringify(s.read(k))!==JSON.stringify(s.before[k]))
  o.ok=!o.different.length&&!o.items&&!o.rows
 }catch(e){o.error=String(e)}
 return JSON.stringify(o)
})()
