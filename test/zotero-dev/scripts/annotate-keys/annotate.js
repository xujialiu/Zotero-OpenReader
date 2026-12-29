(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{check,wait,pause}=s,o={};let item,x;
 try{
 for(const [k,v] of [['readAloud.sentenceDelayEnabled',true],['readAloud.sentenceDelayMs',4000]]){s.before[k]=s.read(k);s.set(k,v)}
 s.seconds=6;item=await s.importPDF('B',s.voice);x=await s.open(item,s.voice);
 const {ir,m}=x;check(!item.getAnnotations().length,'annotations');
 await ir._loadSDT();
 const pos=Cu.cloneInto({pageIndex:0,rects:[[340,663,350,669]]},x.r._iframeWindow);
 o.range=JSON.parse(JSON.stringify(ir._sdt.mapper.sourceToSDTPosition(pos)));check(o.range,'range');
 x.r._iframeWindow.document.notifyUserGestureActivation();ir.startReadAloudAtPosition(pos);
 const session=async()=> (await x.engine()).session;
 await wait(async()=> (await session())?.playing);await pause(300);
 const e=await x.engine();o.first=[e.session.currentIndex,m.activeSegment?.text,e.audio.state,e.session.playbackTime,m.speed];
 check(o.first[0]===4&&o.first[4]===1,'target');
 await wait(async()=> (await session()).playbackTime>=4,5500);
 o.pausedAt=(await session()).playbackTime;m.pause();await pause(150);check(m.paused,'pause');m.play();
 const mark=async(key,code,type,text)=>{
 const n=item.getAnnotations().length;
 const a=o[key]={text,consumed:s.press(key,'Key'+key,code)};
 await wait(()=>item.getAnnotations().length>n&&ir._state.readAloudState.annotationPopup,2000);
 const ann=item.getAnnotations()[n];a.key=ann.key;a.popup=ir._state.readAloudState.annotationPopup.annotation.id;a.actual=ann.annotationText;a.type=ann.annotationType;
 check(a.key===a.popup&&a.actual===text&&a.type===type&&a.consumed===1,'annotation');
 ir.dismissReadAloudAnnotationPopup()
 };
 await wait(async()=> (await session()).inGap,4500);o.gap=(await session()).inGap;
 await mark('H',72,'highlight',o.first[1]);
 await wait(async()=> (await session()).currentIndex===5,6000);o.last=m.activeSegment.text;
 await wait(()=>m.paused,8500);
 const end=await session();o.end=[m.active,m.paused,m.error,end.currentIndex,end.position];
 await mark('U',85,'underline',o.last);o.ok=m.paused&&m.active&&!m.error&&end.currentIndex===null&&item.getAnnotations().length===2;
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{
 if(x){x.ir.dismissReadAloudAnnotationPopup();x.ir.toggleReadAloudPopup(false)}
 if(item)for(const a of item.getAnnotations())await a.eraseTx();
 Zotero.getMainWindow().minimize()
 }
 return JSON.stringify(o)
})()
