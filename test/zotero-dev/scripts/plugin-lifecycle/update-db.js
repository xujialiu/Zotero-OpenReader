(async()=>{
 const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={},z=Zotero;
 try{
 const {check,diag}=s;
 s.db=async fn=>{
 const p=(await diag('position')).database,a=await diag('positionSync');
 check(s.bound()&&s.gates()&&s.read('webdav.enabled').user&&!s.get('webdav.enabled')&&!a.folder&&!a.enabled&&!a.configured&&
 s.get('readAloud.volume')===0&&await s.quiet()&&p.userVersion===6&&p.path===PathUtils.join(PathUtils.parent(PathUtils.profileDir),'data','zotero-tts.sqlite'),'DB safety');
 const db=new z.DBConnection(p.path);
 try{return await fn(db)}finally{await db.closeDatabase()}
 };
 s.rows=()=>s.db(async db=>{
 const out={};
 for(const n of ['positions','deletions','documents','document_positions']){
 const cols=(await db.queryAsync('PRAGMA table_info('+n+')')).map(c=>c.name);
 out[n]=(await db.queryAsync('SELECT * FROM '+n)||[]).map(r=>Object.fromEntries(cols.map(c=>[c,r[c]])));
 }
 return out;
 });
 s.counts=async()=>Object.values(await s.rows()).map(rows=>rows.length);
 o.counts=await s.counts();o.memory=await s.tables();
 o.ok=![...o.counts,...o.memory].some(Boolean);
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
