(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={mode:params.mode};
 const {rs,m,check,wait,change,visible,diag,open,pause,doc}=s,[a,b]=rs;
 const snap=async()=>({flags:s.flags(),visible:rs.map(visible),active:rs.map(r=>m(r).active),
   paused:rs.map(r=>m(r).paused),tier:s.tier(),last:(await diag('zoteroRefusals')).last,
   reminders:[...s.reminders],closed:[...s.closed],nodes:rs.map(r=>!!doc(r).getElementById('ztts-zotero-reminder'))});
 try{
   check(['out','back','fresh'].includes(o.mode)&&s.safe(),'mode');
   if(visible(b)){
     doc(b).getElementById('ztts-player-toggle').click();
     await wait(()=>!visible(b)&&!m(b).active);await pause(350);
   }
   if(!s.signed){await change(true);await pause(400)}
   s.closed.fill(0);s.trace.length=0;
   s.refuse=true;open(b);
   await wait(()=>s.release&&visible(b));
   o.held=await snap();
   check(rs.every(r=>m(r).selectedVoiceID===s.id&&visible(r))&&m(a).paused,'pair');
   if(o.mode!=='fresh'){
     await change(false);await pause(300);
     if(o.mode==='back'){await change(true);await pause(300)}
   }
   o.flags=s.flags();s.release();await pause(800);
   const x=o.after=await snap();
   check(s.safe(),'unsafe');
   o.ok=o.mode==='fresh'?x.visible.every(v=>!v)&&!x.tier[0]&&x.tier[1]!==o.held.tier[1]&&
     x.reminders[0]+x.reminders[1]===1&&x.closed.join()==='1,1'&&x.last?.action==='daily-limit'&&x.last.closed===2:
     x.visible.every(Boolean)&&x.active.every(Boolean)&&x.tier.join()===o.held.tier.join()&&
     x.reminders.join()==='0,0'&&x.closed.join()==='0,0'&&JSON.stringify(x.last)===JSON.stringify(o.held.last);
 }catch(e){o.error=e.message.replace(/\/[^ ]+/g,'<path>');o.line=e.lineNumber;try{o.now=await snap()}catch{}}
 finally{s.release?.();o.trace=s.trace}
 return JSON.stringify(o);
})()
