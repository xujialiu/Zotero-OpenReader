(async()=>{
 const {state:{positionsCase:s},params:{args}}=Zotero.ZoteroTTSRun;
 const [fmt,count,per,mode]=args,n=+count,k=+per,r=s.reader(),w=Zotero.getMainWindow(),win=r._iframeWindow;
 const ir=Cu.waiveXrays(r._internalReader),m=ir._readAloudManager,v=ir._primaryView;
 const {check}=s,undo=[],o={fmt,n,k},now=()=>w.performance.now(),clone=x=>Cu.waiveXrays(Cu.cloneInto(x,win));
 const diag=async()=> (await s.diag('segmentPreparation')).readers.find(x=>x.itemID===r.itemID).state;
 check(s.safe()&&await s.quiet()&&!m.active&&!m.segments&&ir._type===fmt,'guard');
 function put(obj,key,value){
 const d=Object.getOwnPropertyDescriptor(obj,key);
 Object.defineProperty(obj,key,{configurable:true,writable:true,value:typeof value==='function'?Cu.exportFunction(value,obj):value});
 undo.push(()=>d?Object.defineProperty(obj,key,d):delete obj[key]);
 }
function book(n,fmt,sentences=4) {
 const content=[],pages=[];
 const sentence='The early morning light fell over the hills as the village slowly came to life beside the river.';
 const text=Array(sentences).fill(sentence).join(' ');
 const count=sentence.replace(/ /g,'').length;
 for(let i=0;i<n;i++) {
   const p=Math.floor(i/5), top=750-(i%5)*140;
   if(!pages[p]) pages.push({contentRange:[[i],[Math.min(n,i+5)]],viewRect:[0,0,612,792]});
   const runs=Array.from({length:sentences},(_,j)=>[0,p,48,top-j*13,48+count*5,top-j*13+11,...Array(count).fill(5)]);
   const pdf=fmt==='pdf';
   content.push({type:'paragraph',flowClass:'body',anchor:pdf?{pageRects:[[p,48,top-13*sentences,528,top+11]]}:{selectorMap:'/6/2!/4/'+(2*i+2)},content:[{text,anchor:pdf?{textMap:JSON.stringify(runs)}:{selectorMap:'/1'}}]});
 }
 return {content,catalog:{pages,outline:[]},metadata:{source:{properties:{language:'en'}}}};
}
 const pref='readAloud.skipPdfFootnotes',before=s.read(pref),original=s.answer,old=ir._readAloudSegments;
 const voiceKey='documentVoices.user/'+s.files[r.itemID];
 s.before[pref]??=before;s.before[voiceKey]??=s.read(voiceKey);
 const doc=clone({});doc.structure=clone(book(n,fmt,k));
 const saved=ir._sdt,mapper=doc.mapper=new saved.mapper.constructor(doc.structure);
 const map=mapper.textNodeSpansToSourcePosition;
 let maps=0,maxBlock=-1,first,begin,last,timer,gap=0,beats=0;
 const tick=()=>{const t=now();if(t-last>gap){gap=t-last;o.worst=[Math.round(last-begin),Math.round(t-begin)]}last=t};
 try{
 check(fmt==='pdf'&&n>=1000&&s.ids.includes(r.itemID),'fixture');
 s.set(pref,true);s.set(voiceKey,JSON.stringify({manual:true,ts:Date.now(),voice:s.voice}));
 w.restore();await s.select(r);await s.pause(500);
 check(s.safe()&&s.get(pref)&&(await s.wrap(r).saved()).voice.id===s.voice.id,'guard');
 const repair=async()=> (await s.diag('skippedLines'))[Zotero.Reader._readers.indexOf(r)];
 const prior=await repair(),expected=args[4]!=='off';
 o.settings=['readAloud.restoreSkippedLines','readAloud.joinSplitSentences'].map(key=>s.read(key));
 check(prior.patched&&prior.enabled===expected&&prior.joinEnabled===expected&&o.settings.every(x=>x.value===expected),'captured repair choices');
 o.loads=[];
 const loadSDT=ir._loadSDT;
 put(ir,'_loadSDT',function(){
   const start=now(),row={at:begin===undefined?null:Math.round(start-begin)};
   o.loads.push(row);
   const promise=Cu.waiveXrays(Reflect.apply(loadSDT,ir,[]));
   promise.then(Cu.exportFunction(value=>{row.ms=Math.round(now()-start);row.same=Cu.waiveXrays(value)===doc},ir));
   return promise;
 });
 put(ir,'_sdt',doc);
 put(mapper,'textNodeSpansToSourcePosition',function(input){
 const spans=Cu.waiveXrays(input);
 maps++;
 for(let j=0;j<spans.length;j++)maxBlock=Math.max(maxBlock,spans[j].blockRef[0]);
 return Reflect.apply(map,mapper,[spans]);
 });
 const posts=s.posts.length;
 s.answer=async(url,opt)=>{if(opt.method==='POST'&&!first)first=now();return original(url,opt)};
 if(mode==="prepared"){const load=now(),pulse=s.pause(5).then(()=>Math.round(now()-load));await ir._loadSDT();o.initialLoad=Math.round(now()-load);o.loadPulse=await pulse;check(ir._sdt===doc,"SDT identity")}
 await s.pause(700);win.document.notifyUserGestureActivation();
 begin=last=now();timer=w.setInterval(()=>{beats++;tick();o.firstBeat??=Math.round(last-begin)},5);
 ir.startReadAloudAtPosition(clone({start:[0,0,1],end:[0,0,2]}));
 o.returnMs=Math.round(now()-begin);
 const e=await s.wait(async()=>{const a=await s.engine();return a?.session?.playing&&a.session.playbackTime>0&&a},12000,12);
 tick();w.clearInterval(timer);
 Object.assign(o,{request:Math.round(first-begin),play:Math.round(last-begin),gap:Math.ceil(gap),beats,maps,maxBlock,notes:e.session.pdfFootnotes,controller:e.controller,index:e.session.currentIndex,clock:e.session.playbackTime,audio:e.audio.state,input:s.posts[posts]?.[3],voice:m.selectedVoiceID});
 o.prep=await diag();
 const after=await repair();
 o.repairs=[after.enabled,after.joinEnabled,after.at>prior.at,after.restored.length,after.joined.length];
 check(o.loads.length&&o.loads.every(x=>x.same)&&after.at>prior.at&&after.enabled===expected&&after.joinEnabled===expected,'repair activation');
 await s.pause(510);o.end=(await s.engine()).session.playbackTime;
 check(s.safe()&&ir._sdt===doc&&e.controller.ours&&e.controller.live&&o.voice===s.voice.id&&o.index===0&&o.input===doc.structure.content[0].content[0].text.split('. ')[0]+'.'&&o.audio==='running'&&o.end>o.clock,'playback');
 check(o.notes?.checked>0&&!o.notes.failed&&o.maps>0&&o.maps<100&&maxBlock>=0&&maxBlock<20,'geometry');
 check(o.prep.path==='batched'&&o.prep.positions==='lazy'&&!o.prep.pending&&!o.prep.fallback&&o.prep.segments===n*k&&o.prep.yields&&beats,'preparation');
 o.ok=true;
 }catch(e){o.error=String(e);o.stack=String(e.stack).slice(0,260);o.prep=await diag()}
 finally{
 w.clearInterval(timer);ir.toggleReadAloudPopup(false);await s.pause(350);
 s.answer=original;while(undo.length)undo.pop()();ir._readAloudSegments=old;
 if(before.user)s.set(pref,before.value);else Services.prefs.clearUserPref(s.full(pref));
 w.minimize();o.restored=ir._sdt===saved&&!m.active&&JSON.stringify(before)===JSON.stringify(s.read(pref))&&s.safe();
 }
 return JSON.stringify(o)
})()
