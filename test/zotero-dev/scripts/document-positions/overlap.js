(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,{check,wait,pause,diag}=s,w=Zotero.getMainWindow(),o={};
 try{
 const file=n=>PathUtils.join(params.inputs,n);
 const labels=JSON.parse(await IOUtils.readUTF8(file('harvest.json')));
 const copy=s.copy||PathUtils.join(params.tmpDir,'linked-'+Date.now()+'.epub');
 if(!s.copy)await IOUtils.copy(file('position-A.epub'),copy,{noOverwrite:true});s.copy=copy;s.original=await IOUtils.read(copy);
 const raw=s.ids[0]||await Zotero.Attachments.linkFromFile({file:copy,libraryID:Zotero.Libraries.userLibraryID,title:'Overlap'});
 const item=typeof raw==='number'?Zotero.Items.get(raw):raw;if(!s.ids.length)s.seed(item,s.voice);o.key=item.key;
 const harvest=async(x,label)=>{
 const i=Cu.waiveXrays(x.ir),sdt=await i._loadSDT(),mapper=Cu.waiveXrays(sdt.mapper);
 const n=labels[label[0]].requests.find(r=>r.label===label).blockIndex;
 const ref=Array.from(mapper._blockEntries[n].ref);let block=sdt.structure;
 for(const j of ref)block=block.content[j];
 const text=block.content[0].text;
 const span={start:[...ref,0,0],end:[...ref,0,text.length]};
 const pos=mapper.sdtToSourcePosition(Cu.cloneInto(span,x.r._iframeWindow)),back=mapper.sourceToSDTPosition(pos);
 check(String(back.start)===String(span.start)&&String(back.end)===String(span.end),'roundtrip');
 const view=String(i._primaryView.toDisplayedRange(pos));return {text,view,pos,n}
 };
 const read=async(x,label)=>{
 await x.select();const t=await harvest(x,label);
 check(t.text===t.view&&t.text.startsWith(label[0]==='A'?'Amber':'Birch'),'edition');
 x.r._iframeWindow.document.notifyUserGestureActivation();x.ir.startReadAloudAtPosition(t.pos);
 await wait(async()=>{const e=(await x.engine()).session;return e?.playing&&e.currentIndex===t.n});
 await pause(650);o[label]=[x.m.activeSegment.text,t.view,(await x.engine()).session.currentIndex];x.m.pause();
 check(o[label][0]===t.text,'segment');await pause(950);await wait(s.quiet)
 };
 const rows=async()=>{
 await wait(s.quiet);const db=await s.rows(),b=db.documents.find(d=>d.key===item.key&&d.libraryID===item.libraryID);
 return {id:b?.documentId,prev:b?.previousDocumentId,quotes:db.document_positions.map(r=>[r.documentId,r.anchorExact]),desktop:db.positions.map(r=>r.pos),stored:(await diag('position')).readers.map(r=>r.stored)}
 };
 const A=s.A=s.A||await s.open(item,s.voice);await read(A,'A1');o.first=await rows();s.aid=o.first.id;
 check(s.aid&&o.first.quotes.some(q=>q[0]===s.aid&&q[1]===o.A1[0]),'A1');
 check(item.key===s.files[item.id]&&await item.getFilePathAsync()===copy&&!(await diag('positionSync')).folder,'link');
 await IOUtils.write(copy,await IOUtils.read(file('position-B.epub')));
 const B=s.B=await s.open(item,s.voice,true);o.same=A.r!==B.r&&A.r.itemID===B.r.itemID;
 const a=await harvest(A,'A4'),b=await harvest(B,'B4');o.views=[a.text,a.view,b.text,b.view];
 check(o.same&&a.text!==b.text&&a.text===a.view&&b.text===b.view,'overlap');
 await wait(s.quiet);const bind=await rows();o.binding=[bind.id,bind.prev];check(bind.id!==s.aid&&bind.prev===s.aid,'binding');
 await read(B,'B4');o.b=await rows();
 await read(A,'A8');o.late=await rows();
 A.ir.toggleReadAloudPopup(false);w.Zotero_Tabs.close(A.r.tabID);await wait(()=>!Zotero.Reader._readers.includes(A.r));await pause(850);
 o.final=await rows();
 o.ok=o.late.stored[0]==null&&!!o.b.stored[1]&&[o.late,o.final].every(t=>t.id===bind.id&&t.quotes.some(q=>q[0]===bind.id&&q[1]===b.text)&&t.quotes.some(q=>q[0]===s.aid&&q[1]===o.A1[0])&&JSON.stringify(t.stored.at(-1))===JSON.stringify(o.b.stored[1])&&JSON.stringify(t.desktop)===JSON.stringify(o.b.desktop));
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{w.minimize()}
 return JSON.stringify(o)
})()
