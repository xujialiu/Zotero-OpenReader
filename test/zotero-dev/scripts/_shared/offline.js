(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
 const {check,set,get,wait,diag}=s;
 try{
 check(s.bound()&&s.gates()&&!get('webdav.enabled')&&!get('readAloud.volume'),'gate');
 const origin=s.origin||='http://127.0.0.1:8973',voice='lantern';
    const wav = seconds => {
      const count=16000*seconds, a=new Uint8Array(44+count*2), v=new DataView(a.buffer);
      for (const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
        for(let i=0;i<str.length;i++) a[at+i]=str.charCodeAt(i);
      }
      for (const [at,n] of [[4,a.length-8],[16,16],[24,16000],[28,32000],[40,2*count]]) v.setUint32(at,n,true);
      for (const [at,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(at,n,true);
      return new w.Blob([a],{type:'audio/wav'});
    };
 if(!s.voice){
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(origin));
      const tag=Array.from(new Uint8Array(digest).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
      s.voice={id:'compatible::@'+tag+':'+voice,lang:'mul'};
      set('system.enabled',false); set('cacheAudio',false);
      set('compatible.baseURL',origin); set('compatible.model','cache-model-a'); set('compatible.voices',voice);
      for(const n of ['readAloud.favoritesOnly','readAloud.favoriteVoices'])s.before[n]=s.read(n); set('readAloud.favoritesOnly',false);check(get('compatible.baseURL')===origin&&s.gates(),'address');set('compatible.enabled',true);
      set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',1);set('readAloud.prefetchRequests',1);
      set('readAloud.globalSpeed',true);set('readAloud.speedPercent',100);
      set('readAloud.defaultVoice',JSON.stringify(s.voice));
      set('readAloud.memory',JSON.stringify({voice:s.voice}));
    }
 s.safe=()=>s.bound()&&s.gates()&&!s.bad&&!s.httpBlocked&&!get('system.enabled')&&get('compatible.enabled')&&get('compatible.baseURL')===origin&&
 !get('cacheAudio')&&!get('webdav.enabled')&&get('readAloud.volume')===0&&JSON.parse(get('readAloud.memory')).voice.id===s.voice.id&&JSON.parse(get('readAloud.defaultVoice')).id===s.voice.id;
 check(s.safe(),'voice');
 const local='http://127.0.0.1:8974',kok={id:'local::af_sample',lang:'en-US'};
 s.wav=wav;s.kok=kok;s.listMode=s.issue===561?'fail':'ready';
 s.answer=async(url,opt)=>{
 const loc=url.startsWith(local+'/'),base=loc?local:origin;
 if(url===base+'/v1/audio/voices'&&(opt.method||'GET')==='GET'){
 if(loc&&s.listMode==='fail')throw Error('fixture listing');
 if(loc&&s.listMode==='hold')await new Promise(resolve=>{s.pending=true;s.release=()=>{s.pending=false;resolve()}});
 return {ok:true,status:200,json:async()=>({voices:[loc?'af_sample':voice]})}
 }
 if(opt.method==='POST'){
 const b=JSON.parse(opt.body);s.posts.push([loc?'local':'compatible',url.slice(base.length),b.voice,b.input]);
 if(loc&&s.timed)return s.timed(b);
 if(url===origin+'/v1/audio/speech'&&b.voice===voice){
 if(s.reject&&await s.reject(b))throw Error('fixture speech');
 return {ok:true,status:200,headers:{get:()=> 'audio/wav'},blob:async()=>wav(s.seconds||30)}
 }}
 s.bad++;throw Error('blocked')
 };
 if([551,561,575].includes(s.issue)){
 check(!get('local.enabled')&&!get('local.headers'),'local credentials');
 set('local.baseURL',local);check(get('local.baseURL')===local,'local URL');
 set('local.enabled',true)
 }
 s.importPDF=async(role,v,file)=>{
 const item=await Zotero.Attachments.importFromFile({file:Zotero.File.pathToFile(PathUtils.join(params.fixturesDir,file||'fixture-'+role.toLowerCase()+'.pdf')),libraryID:Zotero.Libraries.userLibraryID,title:'Offline '+role});
 s.seed(item,v);return item
 };
 s.seed=(item,v)=>{
 s.ids.push(item.id);s.files[item.id]=item.key;
 const key='documentVoices.user/'+item.key;
 s.before[key]=s.read(key);check(!s.before[key].user,'collision');
 set(key,JSON.stringify({manual:true,ts:Date.now(),voice:v}))
 };
 s.select=async r=>{if(r._window===w||r.tabID)w.Zotero_Tabs.select(r.tabID);else r._window.focus();r._iframeWindow.focus();await s.pause(350)};
 s.open=async(item,v,windowed=false)=>{
 w.restore();await wait(()=>w.windowState!==2);
 const old=[...Zotero.Reader._readers];Zotero.Reader.open(item.id,null,{openInWindow:windowed});
 const r=await wait(()=>Zotero.Reader._readers.find(x=>!old.includes(x)&&x.itemID===item.id&&x._internalReader?._readAloudManager),23000,150);
 await s.select(r);
 const x=s.wrap(r);await wait(async()=> (await x.player())?.ready);
 const sv=(await x.saved()).voice;
 check(sv.id===v.id&&sv.lang===v.lang&&s.bound()&&s.http()&&!s.bad&&!get('readAloud.volume')&&!get('webdav.enabled'),'saved');
 return x
 };
 s.wrap=r=>{
 const idx=()=>Zotero.Reader._readers.indexOf(r),doc=r._iframeWindow.document,frame=doc.getElementById('ztts-player-frame');
 const q=sel=>Cu.waiveXrays(doc.getElementById('ztts-player-frame').contentWindow).document.querySelector(sel);
 return {r,frame,q,m:r._internalReader._readAloudManager,ir:r._internalReader,
 select:()=>s.select(r),toggle:()=>doc.getElementById('ztts-player-toggle').click(),
 saved:async()=>(await diag('documentVoices')).readers[idx()].saved,
 player:async()=>(await diag('pluginPlayer')).readers[idx()],
 engine:async()=>(await diag('engine')).readers[idx()],
 list:async()=>(await diag('liveVoiceList'))[idx()]};
 };
 s.press=(key=' ',code='Space',keyCode=32)=>{
 const t=Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
 check(t.beginInputTransactionForTests(w),'tip');
 const ev=(key,code,keyCode)=>new w.KeyboardEvent('',{key,code,keyCode,shiftKey:true,bubbles:true,cancelable:true});
 t.keydown(ev('Shift','ShiftLeft',16));
 try{return t.keydown(ev(key,code,keyCode))}finally{t.keyup(ev(key,code,keyCode));t.keyup(ev('Shift','ShiftLeft',16));t.endInputTransaction?.()}
 };
 o.ok=s.http()&&s.bound()&&!s.bad;o.voice=s.voice;
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
