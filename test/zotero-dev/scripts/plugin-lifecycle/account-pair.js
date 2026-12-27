(async()=>{
 const z=Zotero,w=z.getMainWindow(),{params,state}=z.ZoteroTTSRun,s=state.positionsCase;
 const {check,wait,pause,get,set,diag}=s;
 const o={events:[],credits:0,catalog:0};
 const R=z.Sync.Runner,L=z.Sync.Data.Local,client=R.getAPIClient,key=L.getAPIKey;
 const items=s.items=[],readers=[],credits={premiumCreditsRemaining:500,standardCreditsRemaining:0};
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
 const deny=()=>{s.bad++;throw Error('unexpected client call')};
 const desc=Object.getOwnPropertyDescriptor(R,'enabled'),box=Cu.getGlobalForObject(z.ZoteroTTS.startup);
 const id=s.id='quill-'+Date.now(),voice={id,lang:'en'},origin='http://127.0.0.1:49121';
 const flags=s.flags=()=>readers.map(r=>r._internalReader._state.loggedIn);
 const trace=s.trace=[],note=s.note=name=>trace.push([name,...flags()]);
 s.signed=true;s.speech=0;s.texts=[];s.local=0;s.rs=readers;
 const hold=()=>new Promise(resolve=>{s.release=()=>{delete s.release;note('release');resolve()}});
 const fake={
   getReadAloudVoices:async()=>{
     o.catalog++;
     const old=s.holdList===true;
     note(old?'old':'current');
     if(old)await hold();
     const marker=id+(old?'-old':'-new');
     return {...credits,voices:{premium:[{voices:{[id]:{label:'Quill'},[marker]:{label:old?'Past':'Present'}},
       locales:{'en-US':[id,marker]},segmentGranularity:'sentence',sentenceDelay:0,creditsPerMinute:1,cacheVersion:7}]}};
   },
   getReadAloudCreditsRemaining:async()=>{o.credits++;return credits},
   getReadAloudAudio:async(seg,v)=>{
     if(v!==id||!seg?.text){note('wrong audio');return deny()}
     s.speech++;s.texts.push(String(seg.text));note('speech');
     if(s.refuse){s.refuse=false;await hold();return {audio:null,error:'daily-limit-exceeded',noStore:true}}
     return answer(String(seg.text),20);
   }
 };
 const stub=fake;
 const api=()=>stub,empty=async()=>null,enabled=()=>s.signed;
 const local=async(url,init={})=>{
   // Settings builds the three public model menus even with those Providers off.
   const menus=['https://api.fish.audio/compat/v1/models',
     'https://openrouter.ai/api/v1/audio/speech/models',
     'https://openrouter.ai/api/v1/models?output_modalities=speech'];
   const menu=menus.indexOf(String(url));
   if(menu>=0&&(init.method||'GET')==='GET'){
     note('menu '+menu);return {ok:true,status:200,json:async()=>({data:[]})};
   }
   if(String(url)!==origin+'/v1/audio/voices'||(init.method||'GET')!=='GET'){note(String(url).startsWith(origin)?'loopback':'other fetch');return deny()}
   s.local++;note('local');return {ok:true,status:200,json:async()=>({voices:['af_quill']})};
 };
 const safe=s.safe=()=>box.fetch===local&&R.getAPIClient===api&&L.getAPIKey===empty&&!s.bad&&!s.httpBlocked&&
   R.enabled===s.signed&&!get('webdav.enabled')&&get('readAloud.volume')===0&&!z.Users.getCurrentUserID();
 const m=s.m=r=>Cu.waiveXrays(r._internalReader._readAloudManager);
 const doc=s.doc=r=>r._iframeWindow.document;
 const frame=s.frame=r=>doc(r).getElementById('ztts-player-frame');
 s.visible=r=>!frame(r).hidden&&frame(r).getBoundingClientRect().width>0&&
   doc(r).getElementById('ztts-player-toggle').getAttribute('aria-expanded')==='true';
 s.open=r=>{
   check(safe()&&flags().every(Boolean)&&JSON.parse(get('readAloud.memory')).voice.id==='local::af_quill','guard');
   doc(r).notifyUserGestureActivation();doc(r).getElementById('ztts-player-toggle').click();
 };
 s.change=async value=>{
   check(safe(),'guard');
   s.signed=value;note(value?'in':'out');
   await z.Notifier.trigger('modify','api-key',[]);
   note('notified');check(flags().every(v=>v===value),'host flags');
 };
 s.clock=async r=>{
   const read=async()=>{const e=(await diag('engine')).readers.find(x=>x.itemID===r.itemID);
     return [e.audio?.state,e.session?.playbackTime]};
   await wait(async()=> (await read())[1]>0);
   const a=await read();await pause(510);return [a,await read()];
 };
 try{
   check(s.gates()&&s.bound()&&await s.quiet()&&!z.Reader._readers.length&&desc.configurable,'gate');
   const block=box.fetch;
   s.restoreClient=()=>{
     check(box.fetch===local&&R.getAPIClient===api&&L.getAPIKey===empty&&
       Object.getOwnPropertyDescriptor(R,'enabled').get===enabled,'ownership');
     Object.defineProperty(R,'enabled',desc);L.getAPIKey=key;R.getAPIClient=client;box.fetch=block;
     check(R.getAPIClient===client&&L.getAPIKey===key&&Object.getOwnPropertyDescriptor(R,'enabled').get===desc.get&&s.bound(),'restore');
     delete s.restoreClient;
   };
   box.fetch=local;R.getAPIClient=api;L.getAPIKey=empty;
   Object.defineProperty(R,'enabled',{configurable:true,get:enabled});
   check(safe(),'guard');
   set('system.enabled',false);set('zotero-premium.enabled',true);set('cacheAudio',false);
   set('local.baseURL',origin);set('local.enabled',true);
   set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',3);set('readAloud.prefetchRequests',1);
   set('readAloud.defaultVoice',JSON.stringify(voice));
   set('readAloud.memory',JSON.stringify({voice:{id:'local::af_quill',lang:'en'}}));
   w.restore();await pause(350);
   for(const label of ['A','B']){
     const file=PathUtils.join(params.fixturesDir,'prefetch-'+label+'.pdf');
     const it=await z.Attachments.importFromFile({file,libraryID:z.Libraries.userLibraryID,title:'Quill '+label});
     items.push({id:it.id,key:it.key,lib:it.libraryID});
     for(const n of ['documentReplacements.user/'+it.key,'documentVoices.user/'+it.key]){
       s.before[n]=s.read(n);check(!s.before[n].user,'existing record');
     }
     z.Reader.open(it.id,null,{openInWindow:label==='B'}).catch(()=>{o.openError=true});
     const r=await wait(()=>z.Reader._readers.find(x=>x.itemID===it.id),5000);
     readers.push(r);
     await wait(()=>r._internalReader?._readAloudManager,6500);
     await r._internalReader._loadSDT();
     await wait(()=>frame(r)&&doc(r).getElementById('ztts-player-toggle'));
     check(m(r)._options.remoteInterface.__zoteroTTSInstance&&safe(),'interface');
   }
   o.flags=flags();o.tab=!!readers[0].tabID;o.window=readers[1]._window!==w&&!readers[1]._window.closed;
   o.ok=o.tab&&o.window&&o.flags.every(Boolean)&&safe();
 }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');o.line=e.lineNumber}
 return JSON.stringify(o);
})()
