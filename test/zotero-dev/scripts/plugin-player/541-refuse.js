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
 s.answer=async(url,opt)=>{
   if(url===origin+'/v1/audio/voices'&&(opt.method||'GET')==='GET')return {ok:true,status:200,json:async()=>({voices:[voice]})};
   if(url===origin+'/v1/audio/speech'&&opt.method==='POST'){
     const b=JSON.parse(opt.body);
     if(b.voice===voice){
       const sec=b.input.includes('green pencil')?17:b.input.includes('stage light')?19: s.issue===522&&b.input.startsWith('The editor checks')?120:7;
       s.posts.push([sec,b.input]);
       return {ok:true,status:200,headers:{get:()=> 'audio/wav'},blob:async()=>wav(sec)};
     }
   }
   s.bad++;throw Error('blocked');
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
 const role=params.role;check(['A','B'].includes(role),'role');s.role=role;
 const item=await Zotero.Attachments.importFromFile({file:Zotero.File.pathToFile(PathUtils.join(params.fixturesDir,'fixture-'+role.toLowerCase()+'.pdf')),libraryID:Zotero.Libraries.userLibraryID,title:'Lumen '+role});
 s.ids.push(item.id);s.files[item.id]=item.key;
 const key='documentVoices.user/'+item.key;
 s.before[key]=s.read(key);check(!s.before[key].user,'collision');
 set(key,JSON.stringify({manual:true,ts:Date.now(),voice:s.voice}));
 if(s.issue===519||role==='A') state.fixture={itemID:item.id};
 const uri=Services.io.newURI((await diag('pluginPlayer')).resource),h=Services.io.getProtocolHandler('resource').QueryInterface(Ci.nsISubstitutingProtocolHandler),saved=h.getSubstitution(uri.host);
 o.original=h.resolveURI(uri);
 const open=async()=>{
 w.restore();w.focus();
 Zotero.Reader.open(item.id);
 const r=await wait(()=>Zotero.Reader._readers.find(x=>x.itemID===item.id&&x._internalReader?._readAloudManager),23000,150);
 w.Zotero_Tabs.select(r.tabID);r._iframeWindow.focus();await s.pause(700);
 const v=(await diag('documentVoices')).readers[0].saved.voice;
 check(v.id===s.voice.id&&v.lang==='mul'&&s.safe(),'voice');o.voice=v;
 return r;
 };
 const player=async()=>(await diag('pluginPlayer')).readers[0];
 const keypress=()=>{
 const t=Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
 check(t.beginInputTransactionForTests(w),'tip');
 const ev=(key,code,keyCode)=>new w.KeyboardEvent('',{key,code,keyCode,shiftKey:true,bubbles:true,cancelable:true});
 t.keydown(ev('Shift','ShiftLeft',16));
 try{return t.keydown(ev(' ','Space',32))}finally{t.keyup(ev(' ','Space',32));t.keyup(ev('Shift','ShiftLeft',16));t.endInputTransaction?.()}
 };
 let r;
 try{
 h.setSubstitution(uri.host,null);
 r=await open();
 const ir=r._internalReader,m=ir._readAloudManager,d=r._iframeWindow.document;
 await ir._loadSDT();
 const row=await wait(async()=>{const p=await player();return p?.failed==='frame'&&p},18000,150);
 o.failed=row.failed;o.ready=row.ready;o.log=(await s.debugText()).includes('player did not finish loading');
 check(o.log&&!o.ready,'timeout');
 const toast=()=>{for(const doc of [d,w.document]){
 const el=doc.getElementById('ztts-speed-toast');if(el&&+doc.defaultView.getComputedStyle(el).opacity>0)return el.textContent.trim()
 }return null};
 o.actions=[];
 for(const name of ['toolbar','key','here']){
 await wait(()=>!toast());
 const a={name,before:toast(),posts:s.posts.length,samples:0};o.actions.push(a);
 if(name==='toolbar')d.getElementById('ztts-player-toggle').click();
 if(name==='key')a.consumed=keypress();
 if(name==='here'){
 // fixture-b.pdf starts at (72,720). Validate the first word through the PDF mapper.
 const pos=Cu.cloneInto({pageIndex:0,rects:[[73,720,96,726]]},r._iframeWindow);
 a.range=JSON.parse(JSON.stringify(ir._sdt.mapper.sourceToSDTPosition(pos)));
 check(a.range?.start?.length&&a.range.end.length,'position');ir.startReadAloudAtPosition(pos);
 }
 const until=Date.now()+1250;
 do{
 a.samples++;a.toast ||= toast();
 const el=d.querySelector('.read-aloud-popup');
 a.active=!!m.active;a.popup=!!ir._state.readAloudState?.popupOpen;a.visible=!!el&&d.defaultView.getComputedStyle(el).display!=='none';
 a.open=!d.getElementById('ztts-player-frame').hidden;a.after=s.posts.length;
 check(!a.active&&!a.popup&&!a.visible&&!a.open&&!a.after,'refusal');
 await s.pause(35);
 }while(Date.now()<until);
 check(!(await player()).open&&a.toast&&(name!=='key'||a.consumed===1),'feedback');
 }
 }finally{h.setSubstitutionWithFlags(uri.host,saved,Ci.nsISubstitutingProtocolHandler.ALLOW_CONTENT_ACCESS);o.restored=h.resolveURI(uri)===o.original}
 check(o.restored,'mapping');
 w.Zotero_Tabs.close(r.tabID);await wait(()=>!Zotero.Reader._readers.includes(r));
 r=await open();await wait(async()=>(await player())?.ready);
 o.reopened=(await player()).failed;o.auto=s.posts.length;check(o.reopened===null&&!o.auto,'reopen');
 o.key=keypress();await wait(()=>s.posts.length,12000);
 o.first=s.posts[0];o.immediate=(await player()).open;await wait(async()=>(await player()).open,5000);o.open=(await player()).open;
 const clock=async()=>{const x=(await diag('engine')).readers[0];return [x.audio?.state,x.session?.playbackTime,x.session?.voice]};
 await s.pause(300);o.clock=[await clock()];await s.pause(550);o.clock.push(await clock());
 o.ok=o.key===1&&o.open&&s.safe();
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{
 for(const r of Zotero.Reader._readers)if(s.ids.includes(r.itemID))r._internalReader?.toggleReadAloudPopup(false);
 w.minimize()
 }
 return JSON.stringify(o);
})()
