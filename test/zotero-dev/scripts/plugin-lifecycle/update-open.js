(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,w=Zotero.getMainWindow(),o={};
 const {check,set,get,wait,diag}=s;
 try{
 check(s.bound()&&s.gates()&&!get('webdav.enabled')&&!get('readAloud.volume'),'gate');
 const origin=s.origin||='https://lumen'+Date.now()+'.invalid',voice='lantern';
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
      set('compatible.enabled',true);
      set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',1);set('readAloud.prefetchRequests',1);
      set('readAloud.globalSpeed',true);set('readAloud.speedPercent',100);
      set('readAloud.defaultVoice',JSON.stringify(s.voice));
      set('readAloud.memory',JSON.stringify({voice:s.voice}));
    }
 s.safe=()=>s.bound()&&s.gates()&&!s.bad&&!s.httpBlocked&&!get('system.enabled')&&get('compatible.enabled')&&get('compatible.baseURL')===origin&&
 !get('cacheAudio')&&!get('webdav.enabled')&&get('readAloud.volume')===0&&JSON.parse(get('readAloud.memory')).voice.id===s.voice.id&&JSON.parse(get('readAloud.defaultVoice')).id===s.voice.id;
 check(s.safe(),'voice');
 const role=params.role;check(['A','B'].includes(role),'role');s.role=role;
 const item=await Zotero.Attachments.importFromFile({file:Zotero.File.pathToFile(PathUtils.join(params.fixturesDir,'prefetch-'+role+'.pdf')),libraryID:Zotero.Libraries.userLibraryID,title:'Lumen '+role});
 s.ids.push(item.id);s.files[item.id]=item.key;
 const key='documentVoices.user/'+item.key;
 s.before[key]=s.read(key);check(!s.before[key].user,'collision');
 set(key,JSON.stringify({manual:true,ts:Date.now(),voice:s.voice}));
 if(s.issue===519||role==='A') state.fixture={itemID:item.id};
 w.restore();await wait(()=>w.windowState!==2);
 await Zotero.Reader.open(item.id);
 const r=await wait(()=>Zotero.Reader._readers.find(r=>r.itemID===item.id&&r._internalReader?._readAloudManager),22000,250);
 const win=r._iframeWindow,proto=win.AudioBufferSourceNode.prototype,old=proto.start;
 const tap=function(...args){
   const result=Reflect.apply(old,this,args);
   s.starts.push([role,Cu.waiveXrays(this).buffer.duration]);
   return result;
 };
 Object.defineProperty(proto,'start',{configurable:true,writable:true,value:tap});
 s.hooks.push(()=>{check(proto.start===tap,'tap');delete proto.start;check(proto.start===old,'original');});
 o.tap=proto.start===tap;
 o.voice=(await diag('documentVoices')).readers.every(v=>v.saved?.voice.id===s.voice.id);
 o.role=role;o.safe=s.safe();o.id=item.id;o.ok=o.tap&&o.voice&&o.safe;
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o);
})()
