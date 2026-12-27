(async()=>{
 const z=Zotero,w=z.getMainWindow(),{params,state}=z.ZoteroTTSRun,s=state.positionsCase;
 const {check,wait,pause,get,set,diag}=s, control=params.control;
 const o={control,events:[],listed:[],unknown:0,credits:0,catalog:0};
 const R=z.Sync.Runner,L=z.Sync.Data.Local,client=R.getAPIClient,key=L.getAPIKey;
 const id='cue-'+Date.now(),voice={id,lang:'en'},target='interleukin helps.';
 const held=[],items=s.items=[],readers=[],credits={premiumCreditsRemaining:500,standardCreditsRemaining:0};
 const answer=(text,seconds)=>{
   const words=Array.from(text.matchAll(/\S+/g),({index:i,0:t},j)=>({
     start:j,end:j+1,charStart:i,charEnd:i+t.length
   }));
   const a=new Uint8Array(44+32000*seconds),v=new DataView(a.buffer);
   for(const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']])
     for(let i=0;i<str.length;i++)a[at+i]=str.charCodeAt(i);
   for(const [at,n] of [[4,a.length-8],[16,16],[24,16000],[28,32000],[40,a.length-44]])v.setUint32(at,n,true);
   for(const [at,n] of [[20,1],[22,1],[32,2],[34,16]])v.setUint16(at,n,true);
   return {...credits,noStore:true,audio:new w.Blob([a],{type:'audio/wav'}),timestamps:words};
 };
 const deny=()=>{o.unknown++;throw Error('unexpected client call')};
 const fake={
   getReadAloudVoices:async()=>{
     o.catalog++;
     return {...credits,voices:{premium:[{voices:{[id]:{label:'Cue'}},locales:{'en-US':[id]},
       segmentGranularity:'sentence',sentenceDelay:0,creditsPerMinute:1,cacheVersion:7}]}};
   },
   getReadAloudCreditsRemaining:async()=>{o.credits++;return credits},
   getReadAloudAudio:async(seg,v)=>{
     if(v!==id||seg==='sample'||!seg?.text)return deny();
     const t=String(seg.text);
     o.events.push(t);
     if(t!==target)return answer(t,30);
     return new Promise(resolve=>{
       const i=held.length;
       held.push(()=>{held[i]=null;o.events.push('release '+i);resolve(answer(t,i?4:3))});
     });
   }
 };
 const stub=new Proxy(fake,{get:(a,n)=>n==='then'?undefined:Object.hasOwn(a,n)?a[n]:deny});
 const api=()=>stub,empty=async()=>null;
 const safe=()=>s.bound()&&R.getAPIClient===api&&L.getAPIKey===empty&&!s.bad&&!s.httpBlocked&&
   !o.unknown&&!get('webdav.enabled')&&get('readAloud.volume')===0&&!z.Users.getCurrentUserID();
 const m=r=>Cu.waiveXrays(r._internalReader._readAloudManager);
 const sample=async r=>{
   const e=(await diag('engine')).readers.find(x=>x.itemID===r.itemID),a=e?.session,t=m(r).activeTimestamp;
   return {voice:a?.voice===id,paused:m(r).paused,index:a?.currentIndex,waiting:a?.waitingIndex,
     time:a?.playbackTime,playing:a?.playing,state:e?.audio?.state,word:t?[t.charStart,t.charEnd]:null,
     error:!!a?.error,order:a?.prefetch?.order};
 };
 const play=async r=>{
   w.Zotero_Tabs.select(r.tabID);await pause(220);
   check(safe()&&r._internalReader._state.loggedIn&&JSON.parse(get('readAloud.memory')).voice.id===id,'unsafe');
   r._iframeWindow.document.notifyUserGestureActivation();
   r._internalReader.toggleReadAloudPopup(true);
 };
 try{
   check(s.gates()&&s.observed&&s.bound()&&await s.quiet()&&!z.Reader._readers.length,'gate');
   R.getAPIClient=api;L.getAPIKey=empty;
   check(safe(),'guard');
   s.restoreClient=()=>{
     check(R.getAPIClient===api&&L.getAPIKey===empty,'ownership');
     L.getAPIKey=key;R.getAPIClient=client;
     check(R.getAPIClient===client&&L.getAPIKey===key,'restore');
     delete s.restoreClient;
   };
   set('system.enabled',false);set('zotero-premium.enabled',true);set('cacheAudio',true);
   set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',1);set('readAloud.prefetchRequests',1);
   set('readAloud.globalSpeed',true);set('readAloud.speedPercent',100);
   set('readAloud.defaultVoice',JSON.stringify(voice));set('readAloud.memory',JSON.stringify({voice}));
   w.restore();await pause(350);
   for(const label of ['A','B']){
     const file=PathUtils.join(params.fixturesDir,'prefetch-'+label+'.pdf');
     const it=await z.Attachments.importFromFile({file,libraryID:z.Libraries.userLibraryID,title:'Cue '+label});
     items.push({id:it.id,key:it.key,lib:it.libraryID});
     const rep='documentReplacements.user/'+it.key;
     for(const n of [rep,'documentVoices.user/'+it.key]){
       s.before[n]=s.read(n);check(!s.before[n].user,'existing record');
     }
     if(label==='B')set(rep,JSON.stringify({rows:[{text:'IL',readAs:'interleukin',mode:'exact',matchCase:true}],ts:Date.now()}));
     z.Reader.open(it.id).catch(()=>{o.openError=true});
     const r=await wait(()=>z.Reader._readers.find(x=>x.itemID===it.id),5000);
     readers.push(r);
     await wait(()=>r._internalReader?._readAloudManager,6500);
     await r._internalReader._loadSDT();
     r._internalReader.setLoggedIn(true);
     const remote=m(r)._options.remoteInterface;
     check(remote.__zoteroTTSInstance&&safe(),'interface');
     check((await stub.getReadAloudCreditsRemaining()).premiumCreditsRemaining>0,'credits');
     const list=JSON.parse(JSON.stringify((await remote.getVoices()).voices));
     const ids=Object.values(list).flatMap(rows=>rows.flatMap(row=>Object.keys(row.voices)));
     o.listed.push(ids.length===1&&ids[0]===id);
     check(o.listed.at(-1),'catalog');
   }
   const [a,b]=readers;
   o.items=items.map(x=>x.key);o.stage='prefetch';await play(a);
   await wait(async()=>held.length&&(await sample(a)).playing);
   o.a=await sample(a);await pause(520);o.clock=(await sample(a)).time;
   check(o.a.voice&&o.a.state==='running'&&o.clock>o.a.time&&o.a.order.includes(1),'clock');
   if(control){
     await z.Notifier.trigger('modify','api-key',[]);
     for(const r of readers)r._internalReader.setLoggedIn(true);
     await pause(300);
   }
   o.signed=readers.every(r=>r._internalReader._state.loggedIn);
   o.stage='wait';await play(b);
   await wait(async()=>m(a).paused&&(await sample(b)).waiting===0&&(!control||held.length===2));
   await pause(380);
   o.before=[await sample(a),await sample(b)];o.calls=held.length;
   check(o.signed&&o.before[1].voice&&o.before[1].waiting===0&&held.length===(control?2:1),'pending');
   if(!control){
     const frame=a._iframeWindow,tab=a.tabID;
     w.Zotero_Tabs.close(tab);
     await wait(()=>!z.Reader._readers.includes(a)&&(Cu.isDeadWrapper(frame)||frame.closed));
     o.closed=true;o.events.push('A closed');o.waiting=(await sample(b)).waiting;
     check(o.waiting===0,'lost waiter');
   }
   o.stage='decode';held[control?1:0]();
   await wait(async()=>{o.first=await sample(b);return o.first.playing&&o.first.word});
   await pause(540);o.last=await sample(b);o.final=held.length;o.heldA=!!held[0];
   o.ok=safe()&&o.final===o.calls&&o.heldA===control&&o.first.index===0&&o.last.index===0&&
     o.first.word.join()==='0,2'&&o.last.time>o.first.time&&o.last.state==='running'&&!o.last.error;
 }catch(e){
   o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.line=e.lineNumber;
   o.snap=[];
   for(const r of readers)try{o.snap.push(await sample(r))}catch{}
 }finally{
   for(const release of held)release?.();
   for(const r of z.Reader._readers)if(items.some(x=>x.id===r.itemID)&&m(r).active)r._internalReader.toggleReadAloudPopup(false);
   await pause(350);
   o.pending=held.filter(Boolean).length;
   if(w.windowState!==2)w.minimize();
 }
 return JSON.stringify(o);
})()
