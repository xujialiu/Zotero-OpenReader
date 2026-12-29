(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,{check,wait,pause,diag}=s,w=Zotero.getMainWindow(),o={};
 try{
 const file=n=>PathUtils.join(params.inputs,n);
 check(s.issue===598&&!s.ids.length&&!s.copy&&s.safe()&&!(await diag('positionSync')).folder,'fresh gate');
 const copy=PathUtils.join(params.tmpDir,'linked-'+Date.now()+'.epub');
 await IOUtils.copy(file('position-A.epub'),copy,{noOverwrite:true});s.copy=copy;s.original=await IOUtils.read(copy);
 const raw=await Zotero.Attachments.linkFromFile({file:copy,libraryID:Zotero.Libraries.userLibraryID,title:'Overlap'});
 const item=typeof raw==='number'?Zotero.Items.get(raw):raw;s.seed(item,s.voice);o.key=item.key;
 s.A=await s.open(item,s.voice);
 o.ok=s.A.r.itemID===item.id&&await item.getFilePathAsync()===copy;
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
