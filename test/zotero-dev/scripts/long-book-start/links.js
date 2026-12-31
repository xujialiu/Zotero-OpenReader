// Match the two distinct page breaks in skipped-lines.test.ts.
(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,r=s.reader(),i=Cu.waiveXrays(r._internalReader);
 const saved=i._sdt,clone=x=>Cu.waiveXrays(Cu.cloneInto(x,r._iframeWindow)),o={};
 s.check(s.safe()&&i._type==='pdf'&&!s.live().active,'guard');
 const content=Array.from({length:12522},()=>({type:'paragraph',flowClass:'body',content:[{text:'A complete paragraph.'}]}));
 function line(j,page,y,text,flowClass='body'){
   Object.assign(content[j],{flowClass,pageRects:[[page,90,y,520,y+11]],content:[{text}]});
 }
 for(const j of [15,19]){
   const page=j===15?1:3;
   line(j,page,60,'Sampson et al. report that 60% of the myopia studies they reviewed, all published after');
   line(j+1,page+1,706,j===15?'2023, had not. The omission matters most in myopia, in which the exposure of interest,':'another line of prose continues the preceding sentence,','excluded');
   line(j+2,page+1,685,'axial elongation, is also the source of the error.');
 }
 content[15].nextPart=[17];content[17].previousPart=[15];
 const doc=clone({structure:{content,metadata:{source:{properties:{language:'en'}}}}});
 doc.mapper=new saved.mapper.constructor(doc.structure);
 const c=doc.structure.content,diag=async()=> (await s.diag('skippedLines'))[Zotero.Reader._readers.indexOf(r)];
 const links=()=>[15,19].map(j=>[c[j].nextPart?.[0],c[j+1].previousPart?.[0],c[j+1].nextPart?.[0],c[j+2].previousPart?.[0],c[j+1].flowClass]);
 const prior=await diag(),start=Date.now();
 try{
   i._sdt=doc;
   let done=0;
   function load(){
     const p=i._loadSDT();
     return new Promise((resolve,reject)=>p.then(Cu.exportFunction(x=>{
       done++;resolve({same:Cu.waiveXrays(x)===doc,links:links(),ms:Date.now()-start});
     },i),Cu.exportFunction(()=>reject(Error('reader load')),i)));
   }
   const a=load(),b=load();
   await s.pause(1);o.pulse=Date.now()-start;o.done=done;o.original=c[15].nextPart[0];
   o.results=await Promise.all([a,b]);
   const d=await diag(),ref=c[15].nextPart;
   o.restores=d.restored.map(x=>x.index);o.joins=d.joined.map(x=>[x.after,x.before]);
   o.enabled=[d.enabled,d.joinEnabled];o.advanced=d.at>prior.at;
   await s.pause(15);o.again=await load();o.once=(await diag()).at===d.at&&ref===c[15].nextPart;
   o.ok=d.patched&&o.enabled.every(Boolean)&&o.advanced&&!o.done&&o.original===17&&o.once&&
     JSON.stringify(o.restores)==='[16,20]'&&JSON.stringify(o.joins)==='[[19,21]]'&&
     [...o.results,o.again].every(x=>x.same&&JSON.stringify(x.links)==='[[16,15,17,16,"body"],[20,19,21,20,"body"]]');
 }finally{i._sdt=saved;o.restored=i._sdt===saved&&s.safe()}
 return JSON.stringify(o);
})()
