// Bind after the gate and after every in-place install with more playback.
(async () => {
  const {state,params}=Zotero.ZoteroTTSRun, s=state.positionsCase, out={};
  const {check,get,set,gates,diag}=s;
  try {
    check(!s.unbind && gates() && get('readAloud.volume')===0 && !(await diag('positionSync')).folder,'isolation');
    const pdf=s.issue===431;
    if (pdf) check(Number.isInteger(params.stubPort) && params.stubPort>1024 && params.stubPort<65536,'stub port');
    s.origin ||= pdf ? 'http://127.0.0.1:'+params.stubPort : 'https://p'+Date.now()+'.invalid';
    const origin=s.origin, folder=origin+'/shelf.invalid/';
    s.native='zotero-openreader-positions.json'; s.shared='openreader-positions.json';
    const names=[s.native,s.shared], legacy=['zotero-tts-positions.json','xujialiu-positions.json'];
    const sandbox=Cu.getGlobalForObject(Zotero.ZoteroTTS.startup);
    const old=sandbox.fetch, response=(status,text)=>({status,ok:status>=200&&status<300,text:async()=>text});
    const w=Zotero.getMainWindow();
    const wav = () => {
      const count=16000*15, a=new Uint8Array(44+count*2), v=new DataView(a.buffer);
      for (const [at,str] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) {
        for(let i=0;i<str.length;i++) a[at+i]=str.charCodeAt(i);
      }
      for (const [at,n] of [[4,a.length-8],[16,16],[24,16000],[28,32000],[40,2*count]]) v.setUint32(at,n,true);
      for (const [at,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(at,n,true);
      return new w.Blob([a],{type:'audio/wav'});
    };
    const voice=pdf?'cache-test-voice':'lantern';
    const intercept=async (input,init={})=>{
      const url=String(input), method=init.method||'GET', name=url.slice(folder.length);
      if (!pdf && url.startsWith(folder) && [...names,...legacy].includes(name)) {
        s.calls.push([method,name]);
        if (method==='GET') {
          if (name===s.native && s.hold) {
            s.events.push('desktop held');
            await new Promise(resolve=>{s.release=()=>{s.release=null;s.hold=false;resolve();};});
            s.events.push('desktop delivered');
          }
          return name in s.files ? response(200,s.files[name]) : response(404,'');
        }
        if(method==='PUT' && names.includes(name)) {
          s.files[name]=String(init.body);
          s.puts.push([name,s.files[name]]);
          return response(204,'');
        }
      }
      if(url===origin+'/v1/audio/speech' && method==='POST' && JSON.parse(init.body).voice===voice) {
        s.calls.push(['speech',voice]);
        if(pdf) return w.fetch(url,{method,body:String(init.body),headers:{'Content-Type':'application/json'},redirect:'error',credentials:'omit'});
        return {ok:true,status:200,headers:{get:()=> 'audio/wav'},blob:async()=>wav()};
      }
      if (url===origin+'/v1/audio/voices' && method==='GET') {
        s.calls.push(['voices',voice]);
        if(pdf) return w.fetch(url,{redirect:'error',credentials:'omit'});
        return {ok:true,status:200,json:async()=>({voices:[voice]})};
      }
      s.bad++;
      throw Error('unexpected request blocked');
    };
    sandbox.fetch=intercept;
    s.bound=()=>sandbox.fetch===intercept;
    s.unbind=()=>{
      check(s.bound(),'fetch ownership');
      sandbox.fetch=old;
      check(sandbox.fetch===old,'fetch restore');
      s.unbind=null; s.bound=null; s.restored.push('fetch');
    };
    check(s.bound(),'interception missing');
    const proof=await sandbox.fetch(origin+'/v1/audio/voices',{method:'GET'});
    check((await proof.json()).voices[0]===voice && s.calls.at(-1)[0]==='voices','voice proof');
    if (!pdf) check((await sandbox.fetch(folder+legacy[0],{method:'GET'})).status===404 &&
      s.calls.at(-1)[1]===legacy[0],'file proof');
    out.intercept=true;
    if (!s.voice) {
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(origin));
      const tag=Array.from(new Uint8Array(digest).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
      s.voice={id:'compatible::@'+tag+':'+voice,lang:'mul'};
      set('system.enabled',false); set('cacheAudio',false);
      set('compatible.baseURL',origin); set('compatible.model','cache-model-a'); set('compatible.voices',voice);
      set('compatible.enabled',true);
      set('readAloud.prefetchCustom',true);set('readAloud.prefetchSentences',1);set('readAloud.prefetchRequests',1);
      set('readAloud.globalSpeed',true);set('readAloud.speedPercent',pdf?50:100);
      if(!pdf) set('webdav.url',folder);
      set('readAloud.defaultVoice',JSON.stringify(s.voice));
      set('readAloud.memory',JSON.stringify({voice:s.voice}));
    }
    s.safe=()=>gates() && get('readAloud.volume')===0 && !get('system.enabled') && get('compatible.enabled') &&
      get('compatible.baseURL')===origin && get('compatible.voices')===voice && s.bound?.() &&
      (!pdf?get('webdav.url')===folder:!get('webdav.enabled')) &&
      JSON.parse(get('readAloud.memory')).voice.id===s.voice.id && JSON.parse(get('readAloud.defaultVoice')).id===s.voice.id && !s.bad;
    out.safe=s.safe(); out.unexpected=s.bad;
    check(out.safe,'voice staging');
    s.catalog=async()=>{
      const l=(await diag('liveVoiceList'))[0], p=(await diag('playerVoiceList'))[0];
      return l?.sources?.compatible==='ready' && l.offered===1 && p?.compatible===1 && p.offered===1;
    };
    s.listed=false;
    if(s.reader()) {check(s.live().active && s.live().paused && s.live().selectedVoiceID===s.voice.id,"paused voice");s.listed=true;}
    out.ok=true;
  } catch(e) {out.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(out);
})()
