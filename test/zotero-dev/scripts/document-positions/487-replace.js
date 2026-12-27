(async()=>{
  const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,f=state.fixture,o={};
  const {check}=s;
  try{
    check(s.issue===487 && s.copy && s.ids.length===1 && !s.live().active && !(await s.diag('positionSync')).folder,'replace gate');
    await s.close();
    const item=Zotero.Items.get(f.itemID);
    check(item.key===f.key && await item.getFilePathAsync()===s.copy,'identity');
    const bytes=await IOUtils.read(PathUtils.join(params.inputs,'position-B.epub'));
    await IOUtils.write(s.copy,bytes);
    const current=await IOUtils.read(s.copy);
    o.key=item.key;o.bytes=current.length;
    o.ok=current.length===bytes.length && bytes.every((x,i)=>current[i]===x) &&
      (current.length!==s.original.length || current.some((x,i)=>s.original[i]!==x));
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
