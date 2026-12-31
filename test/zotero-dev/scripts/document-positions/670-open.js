(async()=>{
  const {params,state}=Zotero.ZoteroTTSRun,s=state.positionsCase;
  s.check(s.issue===670 && s.safe() && !state.fixture,'fresh simulation');
  const source=await IOUtils.readUTF8(PathUtils.join(params.root,'test','zotero-dev','scripts','_shared','positions-open.js'));
  const path="PathUtils.join(params.inputs,pdf?'resume-gap.pdf':'position-A.epub')";
  s.check(source.includes(path),'review fixture path');
  const o=JSON.parse(await (0,eval)(source.replace(path,"PathUtils.join(params.fixturesDir,'fixture-a.pdf')")));
  const db=await s.tables();
  o.ids=db.documents.map(d=>d.documentId);
  o.browsing=[db.positions.length,db.document_positions.length];
  o.ok=!!o.ok && o.ids.length===1 && o.ids[0]==='sha256:6c389f205d9c915929973615340896daf50856b1810c958f820fd891c3eecb67' && !o.browsing.some(Boolean);
  return JSON.stringify(o);
})()
