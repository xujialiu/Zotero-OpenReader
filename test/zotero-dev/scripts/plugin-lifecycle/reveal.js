(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{wait,check,pause}=s,o={events:[]},w=Zotero.getMainWindow();
 try{
 const x=s.wrap(s.B.r),m=Cu.waiveXrays(x.m),f=x.frame;
 await x.select();await wait(async()=> (await x.player()).ready);
 const e=await x.engine(),p=await s.diag('pluginPlayer');
 o.before=[s.B.m===x.m,m.active,m.paused,m.error,f.hidden,p.resource!==s.resource,e.stats.adopted,e.controller.ours,!x.ir.getSelectionPosition()];
 check(o.before.every((v,i)=>i===3?!v:!!v)&&s.bound()&&s.http(),'retained');
 const count=s.posts.length,n=s.starts.length,start=Date.now();
 const record=what=>o.events.push([Date.now()-start,what,m.paused,m.error,f.hidden]);
 const opts=m._options,old=opts.onStateChange,hook=Cu.exportFunction(function(...args){record('state');return Reflect.apply(old,opts,args)},x.r._iframeWindow);
 const observe=new w.MutationObserver(()=>record('frame'));
 const listener=ev=>{if(ev.code==='Space')record(ev.isTrusted&&ev.shiftKey?'trusted':'other')};
 try{
 opts.onStateChange=hook;observe.observe(f,{attributes:true,attributeFilter:['hidden']});w.addEventListener('keydown',listener,true);
 s.reject=b=>{if(b.input!==s.target)return false;record('reject');return true};
 o.key=s.press();await wait(()=>m.error&&m.paused);await wait(()=>!f.hidden,3000);await pause(450)
 }finally{opts.onStateChange=old;o.restored=opts.onStateChange===old;observe.disconnect();w.removeEventListener('keydown',listener,true)}
 const a=await x.player(),rect=f.getBoundingClientRect();
 o.after=[a.open,a.state.playing,a.state.retry,rect.width,rect.height,x.r._iframeWindow.document.getElementById('ztts-player-toggle').getAttribute('aria-expanded')];
 const btn=x.q('.status-button');o.status=btn.title;btn.click();await pause(300);
 o.retry=x.q('.retry[data-operation="playback"]')?.getBoundingClientRect().width;
 o.targets=s.posts.slice(count).filter(b=>b[3]===s.target).length;o.starts=s.starts.length-n;
 o.race=o.events.some(v=>v[1]==='state'&&v[2]&&v[3]==='network'&&v[4]);
 o.ok=o.race&&o.restored&&a.open&&!a.state.playing&&a.state.retry==='playback'&&rect.width>0&&rect.height>0&&o.after[5]==='true'&&o.retry>0&&o.targets===1&&!o.starts;
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{w.minimize()}
 return JSON.stringify(o)
})()
