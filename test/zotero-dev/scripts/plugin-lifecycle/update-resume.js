(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={};
 const {check,wait,pause}=s;
 try{
 const i=Cu.waiveXrays(s.reader()._internalReader),m=s.live();
 const visible=(x,n)=>s.stable(x)&&x.open&&!x.a[0]&&x.a[1]==='true'&&x.a[3]>0&&x.a[4]>0&&x.playing&&
   x.starts===n&&x.index===s.index&&x.expanded===x.expected&&x.a[2]===x.layout[0]&&x.layout[0]===x.layout[1];
 const trusted=k=>k[0]===1&&k[1].length===1&&k[1][0][0]&&k[1][0][1];
 const resume=async()=>{
   check(s.safe()&&m.paused&&m.active&&m.segments&&!i.getSelectionPosition()&&!i._primaryView.getSelectionPosition(),'paused');
   if(params.native){
     i.startReadAloudAtPosition();await pause(520);return 'native';
   }
   return s.press('Space');
 };
 o.first=await resume();o.shown=await s.inspect();
 check((params.native||trusted(o.first))&&visible(o.shown,2),'first resume');
 o.key=await s.press('KeyP');o.moved=await s.inspect();
 check(trusted(o.key)&&visible(o.moved,2)&&o.moved.layout[0]===({top:'A',A:'B',B:'top'})[o.shown.layout[0]],'layout');
 m.pause();await pause(250);
 o.second=await resume();o.again=await s.inspect();
 await pause(540);const end=await s.inspect();
 o.end=[end.clock,end.starts,end.otherClosed];o.starts=s.starts;
 o.ok=(params.native||trusted(o.second))&&visible(o.again,3)&&visible(end,3)&&end.clock[1]>o.again.clock[1];
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 finally{if(!s.live().paused)s.live().pause()}
 return JSON.stringify(o)
})()
