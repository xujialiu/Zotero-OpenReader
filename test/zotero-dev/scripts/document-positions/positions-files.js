(async()=>{
  const {state}=Zotero.ZoteroTTSRun, s=state.positionsCase, f=state.fixture,o={};
  const {check,diag,wait,live,set,native,shared}=s;
  try {
    check(s.safe() && s.issue!==431 && state.positions.A8 && s.ids.length===1 && s.listed,'file setup');
    const pos=state.positions;
    s.desktop=(label,ts)=>JSON.stringify({format:'zotero-tts-positions',version:1,items:[
      {lib:f.lib,key:f.key,pos:pos[label].pos,ts}]});
    s.entry=(i,label,at)=>({id:s.ids[i],format:'epub',publicationId:null,locator:'epubcfi('+pos[label].path+')',
      anchor:{exact:pos[label].sentence,prefix:'',suffix:''},stamp:{at,device:'Lantern Quay'}});
    s.phone=items=>JSON.stringify({format:'xujialiu-positions',version:1,items:items.sort((a,b)=>a.id.localeCompare(b.id))});
    s.stats=async()=>{
      const a=await diag('positionSync');
      return [a.transport,a.shared.transport].map(t=>[t.syncs,t.lastTrigger,t.lastOutcome,t.adopted,t.uploaded,t.running]);
    };
    s.enable=async held=>{
      check(s.safe() && s.bound() && await s.quiet() && !(await diag('positionSync')).folder,'enable guard');
      const before=await s.stats();
      s.hold=!!held;
      set('webdav.syncPositions',true);set('webdav.enabled',true);
      if (held) {
        await wait(async()=>{
          const t=(await s.stats())[1];
          return s.release && t[0]>before[1][0] && !t[5] && t[2]==='ok';
        });
        await wait(async()=> (await s.tables()).document_positions.some(x=>x.documentId===s.ids[1] && x.stampAt===150));
        s.events.push('B4 verified');
        s.release();
      }
      await wait(async()=> (await s.stats()).every((t,i)=>t[0]>before[i][0] && !t[5]));
      await wait(s.quiet);
      return s.stats();
    };
    const upgrade=s.issue===486;
    check(upgrade ? s.pauseAt && live().paused && s.index()===1 : !live().active,'reading state');
    const ts=s.stamp=upgrade?Math.max(s.pauseAt+1,Date.now()):200;
    const target=upgrade?'A8':'A1';
    s.files[native]=s.desktop(target,upgrade?ts:100);
    s.files[shared]=s.phone([s.entry(0,'A8',ts)]);
    o.stats=await s.enable(false);
    const db=await s.tables(), row=db.positions[0], quote=db.document_positions[0];
    o.stored=await s.stored();o.active=live().active;o.paused=live().paused;o.current=s.index();
    o.ts=row?.ts;o.incoming=row?.incoming;o.at=quote?.stampAt;o.exact=quote?.anchorExact;
    o.fixture=row?.key===f.key && quote?.documentId===s.ids[0];
    o.ok=o.fixture && o.stats.every(t=>t[2]==='ok' && t[3]===1) && o.stored?.value===pos[target].pos.value &&
      JSON.parse(row.pos).value===o.stored.value && o.at===ts && o.exact===pos.A8.sentence &&
      (upgrade ? o.ts===ts && o.incoming===1 && o.paused && o.current===1 : o.ts===100 && !o.active);
    s.beforeReload=JSON.stringify(s.files);
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.bad=s.bad;}
  finally {await s.suspend();if(s.issue===486)s.unbind?.();}
  return JSON.stringify(o);
})()
