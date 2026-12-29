(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
 s.seconds=120;
 const x=s.B=await s.open(await s.importPDF('B',s.voice),s.voice);
 const proto=x.r._iframeWindow.AudioBufferSourceNode.prototype,old=proto.start;
 const tap=function(...args){const v=Reflect.apply(old,this,args);s.starts.push(Cu.waiveXrays(this).buffer.duration);return v};
 Object.defineProperty(proto,'start',{configurable:true,writable:true,value:tap});
 s.hooks.push(()=>{s.check(proto.start===tap,'tap');delete proto.start;s.check(proto.start===old,'restore')});
 s.resource=(await s.diag('pluginPlayer')).resource;
 o.key=s.press();await s.wait(()=>s.starts.length);
 o.t0=(await x.engine()).session.playbackTime;await s.pause(550);const e=await x.engine();
 o.t1=e.session.playbackTime;o.target=s.target=s.posts[0][3];o.starts=s.starts.slice();
 o.ok=e.audio.state==='running'&&o.t1>o.t0&&e.session.voice===s.voice.id&&o.starts.length===1;
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
