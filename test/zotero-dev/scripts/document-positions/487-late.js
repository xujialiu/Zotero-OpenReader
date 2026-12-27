(async()=>{
  const {state}=Zotero.ZoteroTTSRun,s=state.positionsCase,p=state.positions,f=state.fixture,o={};
  const {check,reader,live,diag,shared,native}=s;
  try{
    check(s.issue===487 && !live().active && s.ids.length===2 && !(await diag('positionSync')).folder,'B gate');
    const r=reader(),mapper=Cu.waiveXrays(r._internalReader._sdt.mapper);
    const mapped=pos=>JSON.parse(JSON.stringify(mapper.sourceToSDTPosition(Cu.cloneInto(pos,r._iframeWindow))));
    const a=mapped(p.A8.pos), b=mapped(p.B8.pos);
    o.selector=p.A8.pos.value;o.aInB=a;o.b=b;
    o.samePaths=Array.from({length:10},(_,i)=>i).every(i=>p['A'+i].sentence!==p['B'+i].sentence &&
      p['A'+i].sentence.length===p['B'+i].sentence.length && p['A'+i].path===p['B'+i].path &&
      JSON.stringify(p['A'+i].pos)===JSON.stringify(p['B'+i].pos));
    const db=await s.tables(),row=db.documents[0];
    o.named=(await s.debugText()).split(s.marker).at(-1).split('\n').filter(l=>l.includes('document named on open') && l.includes(f.key)).length;
    o.binding=[row.key,row.documentId.slice(0,19),row.previousDocumentId?.slice(0,19),row.retiredThrough];
    o.speech=s.calls.filter(x=>x[0]==='speech').length;
    check(o.named && o.samePaths && a?.start && JSON.stringify(a)===JSON.stringify(b) && o.speech===0 &&
      row.key===f.key && row.documentId===s.ids[1] && row.previousDocumentId===s.ids[0] && row.retiredThrough===100,'overlap or binding');
    const repeat=!!s.late;
    s.files[shared]=s.phone([s.entry(0,'A8',200),s.entry(1,'B4',150)]);
    s.files[native]=s.desktop('A8',200);
    const start=s.events.length;
    o.stats=await s.enable(true);o.order=s.events.slice(start);
    o.stored=await s.stored();
    s.quotes=async()=>{
      const entries=JSON.parse(s.files[shared]).items;
      const dbs=(await s.tables()).document_positions;
      return s.ids.map((id,i)=>{
        const item=entries.find(x=>x.id===id),q=dbs.find(x=>x.documentId===id);
        const expected=p[i?'B4':'A8'].sentence;
        return {id:id.slice(0,19),quote:q?.anchorExact,at:q?.stampAt,file:item?.stamp.at,
          match:item?.anchor.exact===expected && q?.anchorExact===expected && item?.stamp.at===q?.stampAt};
      });
    };
    o.quotes=await s.quotes();
    o.ok=o.order.join(',')==='desktop held,B4 verified,desktop delivered' && o.stored===null && !live().active &&
      o.stats.every(t=>t[2]==='ok') && o.stats[1][3]===(repeat?0:1) &&
      o.quotes.every((x,i)=>x.match && x.at===(i?150:200));
    if(o.ok)s.late=(s.late||0)+1;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.events=s.events;o.bad=s.bad;}
  finally {await s.suspend();}
  return JSON.stringify(o);
})()
