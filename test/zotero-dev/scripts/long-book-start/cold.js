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
function makeLayout(n,fmt,sentences) {
 const content=[],pages=[];
 const parts=['The early morning light fell over the hills as the village slowly came to life beside the river',
 'and people began to leave their homes to walk down to the main square near the old stone bridge',
 'where the market stalls stood in a long row and a man was fixing the wheel on a wooden cart',
 'while his friend searched for a missing tool under the worn boards beside an old wooden fence.'];
 const text=Array(sentences).fill(parts.join(' ')).join(' ');
 const counts=parts.map(s=>s.replace(/ /g,'').length);
 const blocks=sentences===1?16:1,lines=sentences*4;
 for(let i=0;i<n;i++) {
   const p=Math.floor(i/blocks),top=750-(i%blocks)*42;
   if(!pages[p])pages.push({contentRange:[[i],[Math.min(n,i+blocks)]],viewRect:[0,0,612,792]});
   const runs=Array.from({length:lines},(_,j)=>[0,p,48,top-j*10,48+counts[j%4]*5,top-j*10+9,...Array(counts[j%4]).fill(5)]);
   content.push({type:'paragraph',flowClass:'body',anchor:{pageRects:[[p,48,top-10*lines,528,top+11]]},content:[{text,anchor:{textMap:JSON.stringify(runs)}}]});
 }
 return {content,catalog:{pages,outline:[]},metadata:{source:{properties:{language:'en'}}}};
}
 const saved=ir._sdt,old=ir._readAloudSegments,oldIndex=v._readAloudParagraphIndex;
 const doc=clone({});doc.structure=clone((k===16?makeLayout:book)(n,fmt,k));
 const mapper=doc.mapper=new saved.mapper.constructor(doc.structure),map=mapper.textNodeSpansToSourcePosition;
 let maps=0,target=0,got,pub,at,calls=0,timer;
 try{
 if(fmt==='pdf'){
 for(const key of ['_readAloudState','_readAloudPositionLocked','_readAloudHighlightedPosition','_readAloudSentenceHighlightedPosition'])put(v,key,v[key]);
 }else{
 put(v._readAloud,'state',v._readAloud.state);put(v._readAloud,'positionLocked',v._readAloud.positionLocked);
 }
 put(mapper,'textNodeSpansToSourcePosition',function(spans){maps++;return Reflect.apply(map,mapper,[Cu.waiveXrays(spans)])});
 put(ir,'_sdt',doc);put(ir,'_loadSDT',()=>doc);
 put(m,'active',true);put(m,'segments',null);put(m,'segmentGranularity','sentence');put(m,'lang','en');
 put(m,'_voice',clone(s.voice));put(m,'selectedVoiceID',s.voice.id);
 put(ir,'_captureReadAloudStart',()=>target?clone({start:[n-2,0,1],end:[n-2,0,2]}):null);put(ir,'_findFirstVisibleSegmentIndex',()=>target);
 put(m,'setSegments',function(list,start){calls++;pub=now();got=Cu.waiveXrays(list);at=start});
 const request=async(path)=>{
 const before=await diag(),initial=maps,prior=calls;
 let beats=0,gap=0,last=now(),start=last;
 function tick(){const t=now();gap=Math.max(gap,t-last);last=t}
 timer=w.setInterval(()=>{beats++;tick()},5);
 await ir._requestReadAloudSegments();
 if(got){
 const state=clone({popupOpen:true,paused:true,active:true,segmentGranularity:'sentence'});
 state.segments=got;
 await v.setReadAloudState(state);
 check((fmt==='pdf'?v._readAloudState:v._readAloud.state).segments===got,'view list');
 }
 const end=now();tick();w.clearInterval(timer);
 const d=await diag(),row=o[path]={beats,gap:Math.ceil(gap),elapsed:Math.round(end-start),publish:Math.round(pub-start),at,calls:calls-prior,maps:maps-initial,path:d.path,positions:d.positions,pending:d.pending,fallback:d.fallback,yields:d.yields,reused:d.reused,total:d.segments,batch:d.longestBatchMs};
 check(d.path===path&&d.positions==='lazy'&&!d.fallback&&!d.pending&&d.segments===n*k&&row.calls===1&&at===target&&row.maps<10,'preparation');
 check(path==='cache'?d.reused===before.reused+1:beats&&d.yields,'scheduling');
 const c=ir._readAloudSegments,a=got[at],num=maps,pos=a.sourcePosition,para=a.paragraphSourcePosition;
 row.memo=!!pos&&!!para&&pos===a.sourcePosition&&para===a.paragraphSourcePosition&&maps===num;
 const word=c.getWordTextSpans(a,0,3)[0],paraSpan=c.getParagraphTextSpans(a)[0],block=doc.structure.content[at/k];row.word=word.block===block&&word.start===0&&word.end===3;row.paragraph=paraSpan.block===block&&paraSpan.start===0&&paraSpan.end===block.content[0].text.length;
 row.text=a.text.slice(0,20);row.source=c._sources.has(a);
 check(row.memo&&row.word&&row.paragraph&&row.source&&row.text.startsWith('The early morning'),'registry');
 };
 if(mode==='split'){
 w.restore();await s.pause(350);ir.toggleVerticalSplit(true);
 await s.wait(()=>ir._secondaryView?._iframeWindow?.document?.body);await s.pause(800);
 const pref='readAloud.skipPdfFootnotes',before=s.read(pref);
 s.before[pref]=before;
 undo.push(()=>before.user?s.set(pref,before.value):Services.prefs.clearUserPref(s.full(pref)));
 s.set(pref,true);
 }
 await request('batched');
 const first=got;
 target=(n-2)*k;await request('cache');check(first===got,'identity');
 if(mode==='split'){
 o.targets=[];
 for(const view of [v,ir._secondaryView]){
 const state=clone({popupOpen:true});state.segments=got;
 for(const key of ['_readAloudParagraphIndex','_readAloudJumpButtonMatch','_readAloudJumpButtonParagraph'])put(view,key,view[key]);
 put(view,'_readAloudState',state);
 put(view,'getClientRect',()=>clone([10,10,150,40]));
 put(view._readAloudJumpButton,'show',()=>{});
 view._buildReadAloudParagraphIndex(got);
 const page=Math.floor((n-2)/5);
 view._updateReadAloudJumpButton(clone({pageIndex:page,rects:[[55,750-((n-2)%5)*140+4]]}));
 o.targets.push([page,view._readAloudJumpButtonParagraph===got[target],maps]);
 check(o.targets.at(-1)[1]&&maps<100,'jump');
 }
 const pref='readAloud.skipPdfFootnotes';
 s.set(pref,false);o.first=o.batched;
 await request('batched');check(got!==first,'skip invalidation');
 }
 o.ok=true;
 }catch(e){o.error=String(e);o.stack=String(e.stack).slice(0,360)}
 finally{w.clearInterval(timer);while(undo.length)undo.pop()();ir._readAloudSegments=old;if(fmt==='pdf')v._readAloudParagraphIndex=oldIndex;if(mode==='split'){ir.disableSplitView();w.minimize()}o.restored=ir._sdt===saved&&!m.active&&!m.segments&&ir._readAloudSegments===old}
 return JSON.stringify(o);
})()
