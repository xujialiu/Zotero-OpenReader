(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase;
 const {rs,m,open,check,wait,pause,diag,visible,change,frame}=s;
 const back=params.back??false,i=back?1:0,r=rs[i],o={back};
 const live=async()=> (await diag('liveVoiceList'))[i];
 const snap=async()=>{
   const a=m(r)._allVoices,ids=[];
   for(let j=0;j<a?.length;j++)ids.push(a[j].id);
   return {flags:s.flags(),visible:visible(r),active:m(r).active,speech:s.speech,live:await live(),
     ids:ids.map(x=>x.replace(s.id,'saved'))};
 };
 try{
   s.trace.length=0;s.holdList=true;
   open(r);
   await wait(async()=>s.release&&(await live())?.sources?.local==='ready');
   const button=frame(r).contentDocument.querySelector('.play');
   o.waiting=button?.dataset.buffering;
   if(button&&!button.disabled){button.click();await pause(100);o.pressed=true}
   o.held=await snap();check(o.held.live.sources.zotero==='loading'&&!m(r).active,'held');
   s.holdList=false;await change(false);
   await wait(async()=> (await live())?.offered===1);
   o.out=await snap();
   if(back){
     await change(true);
     await wait(async()=> (await live())?.offered===3);
   }
   s.release();await pause(420);
   o.after=await snap();
   const a=o.after;
   check(a.visible&&!a.active&&!a.speech&&a.ids.includes('local::af_quill')&&
     !a.ids.includes('saved-old')&&a.ids.length===(back?3:1)&&(!back||a.ids.includes('saved-new')),'stale');
   if(back){
     const play=frame(r).contentDocument.querySelector('.play');
     check(s.safe()&&!play.disabled,'play');
     play.click();o.clock=await s.clock(r);o.saved=m(r).selectedVoiceID===s.id;
     o.calls=s.speech;o.distinct=new Set(s.texts).size;
     o.first=s.texts.filter(t=>t===s.texts[0]).length;
     check(o.first===1,'duplicate');m(r).togglePaused();
     check(o.saved&&m(r).paused&&o.clock[1][1]>o.clock[0][1],'playback');
   }else await change(true);
   o.ok=s.safe();
 }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.line=e.lineNumber;try{o.now=await snap()}catch{}}
 finally{s.release?.();o.trace=s.trace}
 return JSON.stringify(o);
})()
