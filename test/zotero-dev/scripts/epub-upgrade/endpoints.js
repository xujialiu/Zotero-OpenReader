(async () => {
  const {state:s, params:p}=Zotero.ZoteroTTSRun;
  const b=s.items[p.book],mapper=b.i._sdt.mapper;
  // Only the fixture ranges without CFI assertions use this simple form.
  s.check(!/[\[\]^]/.test(b.old),'Unsupported CFI');
  const [base,start,end]=b.old.slice(8,-1).split(',');
  const point=(part,isEnd)=>{
    const [path,n]=(base+part).split(':');
    return !!mapper._pointToContentPoint(path,Number(n),isEnd);
  };
  const segment=b.list()[Number(p.action)];
  return JSON.stringify({start:point(start,false),end:point(end,true),
    sameList:segment.sourcePosition.value.startsWith('epubcfi('+base+'/'),
    definition:b.definition?b.list()[Number(p.action)+1].text.trim()===b.definition.trim():undefined});
})()
