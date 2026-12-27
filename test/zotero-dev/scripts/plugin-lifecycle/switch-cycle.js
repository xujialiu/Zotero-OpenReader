// One bounded call. Observe the real host entries and completion callbacks.
(async()=>{
 const z=Zotero,{state,params}=z.ZoteroTTSRun,s=state.positionsCase,w=z.getMainWindow();
 const {check,wait,pause,diag}=s,mode=params.mode,id='zotero-tts@xujialiu.top';
 const o={mode,events:[]},t=Date.now(),mark=x=>o.events.push([Date.now()-t,x]);
 const proto=z.DBConnection.prototype,close=proto.closeDatabase,file=z.File,read=file.getResourceAsync;
 const path=PathUtils.join(PathUtils.parent(PathUtils.profileDir),'data','zotero-tts.sqlite');
 let release,timer,held=false,used=false,armed=false,uri;
 const delivery=async value=>{
   used=held=true;mark('completed');
   await new Promise(resolve=>{
     release=()=>{if(held){held=false;w.clearTimeout(timer);mark('release');resolve()}};
     timer=w.setTimeout(()=>{o.auto=true;release()},1000);
   });
   return value;
 };
 function locale(url){
   if(url!==uri||!z.ZoteroTTS||used)return Reflect.apply(read,this,arguments);
   file.getResourceAsync=read;
   return Reflect.apply(read,this,arguments).then(delivery);
 }
 function receipt(permanent){
   if(this===z.DB||this._externalDB!==false||this._dbName!=='zotero-tts'||
      this._dbPath!==path||permanent!==true||!this._connection||this.closed||used)
     return Reflect.apply(close,this,arguments);
   proto.closeDatabase=close;
   const result=Reflect.apply(close,this,arguments);
   return result.then(v=>{
     if(this.closed!==true||this._connection!==false)return v;
     o.closed=true;return delivery(v);
   });
 }
 const done=(p,r)=>{if(p.id===id)mark('done '+r)};
 const observer={startup:done,shutdown:done};
 const log=l=>{
   for(const m of ['startup','shutdown'])if(l.includes("Calling bootstrap method '"+m+"' for plugin "+id+' ')){
     mark(m);
     if(!armed&&mode==='locale'&&m==='startup'&&l.includes('ADDON_ENABLE')&&file.getResourceAsync===read){
       file.getResourceAsync=locale;armed=true;
     }
     if(!armed&&mode==='close'&&m==='shutdown'&&l.includes('ADDON_DISABLE')&&proto.closeDatabase===close){
       proto.closeDatabase=receipt;armed=true;
     }
   }
   for(const x of ['Closing database','Database closed','[zotero-tts] started','[zotero-tts] stopped'])
     if(l.includes(x))mark(x);
 };
 const count=x=>o.events.filter(e=>e[1]===x).length;
 const pending=()=>z.ZoteroTTSPendingShutdown,queued=()=>z.ZoteroTTSPendingStartup;
 try{
   const {AddonManager}=ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
   const a=await AddonManager.getAddonByID(id),on=mode==='on',off=mode==='off',cold=mode==='locale';
   check(['on','off','close','locale'].includes(mode)&&a.id===id&&a.version==='1.18.0-beta'&&
     a.isActive===(off||mode==='close')&&!pending()&&!queued()&&!s.bad&&!s.httpBlocked,'initial');
   uri=a.getResourceURI('locale/en-US/zotero-tts.ftl').spec;
   check(uri==='jar:file://'+PathUtils.join(PathUtils.profileDir,'extensions',id+'.xpi')+'!/locale/en-US/zotero-tts.ftl','URI');
   if(a.isActive){
     await wait(s.quiet);
     const p=await diag('position');
     check(s.safe()&&p.store.state==='open'&&p.database.path===path&&p.database.userVersion===6&&
       !(await diag('positionSync')).folder,'store');
   }
   z.Debug.addListener(log);z.Plugins.addObserver(observer);
   if(cold||on)await a.enable();else await a.disable();
   if(cold||mode==='close'){
     await wait(()=>held||count('done '+(cold?3:4)),1500,10);
     check(held,'delivery missed');
     if(cold){
       o.starting=JSON.parse(z.ZoteroTTS.diagnostics.startup()).steps===null;
       check(o.starting,'already started');
     }else{
       const stopping=pending();check(stopping,'shutdown missing');
       await a.enable();
       await wait(()=>queued()&&count('startup'),600,5);
       o.same=pending()===stopping;check(o.same&&held,'old stop');mark('queued');
     }
     await a.disable();
     await wait(()=>pending()&&!queued()&&count('shutdown')===(cold?1:2),650,5);
     check(held,'late');mark('pending stop, no queued start');release();
   }
   await wait(()=>count('done 3')===Number(!off)&&count('done 4')===(on?0:mode==='close'?2:1));
   await pause(650);
   o.active=a.isActive;o.globals=[z.ZoteroTTS,queued(),pending()].map(x=>typeof x);
   o.trace=s.trace.slice(-6);
   if(on){
     const b=JSON.parse(z.ZoteroTTS.diagnostics.startup());
     o.steps=b.steps.filter(x=>x.ok).length;o.failed=b.failed;
     o.safe=s.safe()&&!(await diag('positionSync')).folder&&await s.quiet();
   }
   o.ok=!o.auto&&o.active===on&&o.globals.join()===(on?'object':'undefined')+',undefined,undefined'&&
     count('[zotero-tts] started')===Number(on)&&count('[zotero-tts] stopped')===Number(!on)&&
     count('Database closed')===Number(off||mode==='close')&&(!on||o.safe&&o.steps===33&&!o.failed.length);
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 finally{
   release?.();
   if(file.getResourceAsync===locale)file.getResourceAsync=read;
   if(proto.closeDatabase===receipt)proto.closeDatabase=close;
   z.Debug.removeListener(log);z.Plugins.removeObserver(observer);
   o.restored=file.getResourceAsync===read&&proto.closeDatabase===close;
 }
 return JSON.stringify(o)
})()
