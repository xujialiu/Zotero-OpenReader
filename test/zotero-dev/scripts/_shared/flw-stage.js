(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase,{check,get,set}=s,o={}
 const gate=()=>!s.erased&&!s.reader()&&s.gates()&&!get('webdav.enabled')&&!get('readAloud.volume')&&!get('local.headers')
 let timer,controller,release,removeGuard
 try{
  check(!s.release&&gate(),'gate')
  check(Number.isInteger(params.stubPort)&&params.stubPort>1024&&params.stubPort<65536,'port')
  const origin='http://127.0.0.1:'+params.stubPort,voice='af_bella',local=params.mode!=='compatible'
  const box=Cu.getGlobalForObject(Zotero.ZoteroTTS.startup)
  if(!s.unbind){
   const old=box.fetch,w=Zotero.getMainWindow()
   if(w.AbortController)controller=new w.AbortController()
   const guard=async(input,init={})=>{
    const url=String(input),method=init.method||'GET'
    const list=url===origin+'/v1/audio/voices'&&method==='GET'
    const say=[origin+'/v1/audio/speech',origin+'/dev/captioned_speech'].includes(url)&&method==='POST'&&JSON.parse(init.body).voice===voice
    if(!list&&!say){s.bad++;throw Error('denied')}
    s.calls.push([url.slice(origin.length)])
    return Zotero.getMainWindow().fetch(url,{method,redirect:'error',credentials:'omit',
     ...(list&&controller?{signal:controller.signal}:{}),...(say?{body:String(init.body),headers:{'Content-Type':'application/json'}}:{})})
   }
   box.fetch=guard
   s.bound=()=>box.fetch===guard
   s.unbind=()=>{
    check(box.fetch===guard,'ownership')
    box.fetch=old
    check(box.fetch===old,'restore')
    s.restored.push('fetch')
    s.unbind=null
   }
   removeGuard=s.unbind
  }
  check(s.bound(),'guard')
  const installed=s.unbind,timeoutMs=5000,until=Date.now()+timeoutMs
  const checkStage=()=>{
   // An overdue reply can run before the timer callback.
   check(Date.now()<until,'fixture timeout')
   check(Zotero.ZoteroTTSRun.state===state&&state.highlightCase===s&&
    s.release===release&&s.unbind===installed&&s.bound(),'stale stage')
  }
  const deadline=new Promise((_,reject)=>{
   // Teardown calls release through suspend before its first wait.
   release=()=>{s.release=null;reject(Error('stage canceled'))}
   s.release=release
   timer=setTimeout(()=>reject(Error('fixture timeout')),timeoutMs)
  })
  // Keep all writes outside the race. An aborted request can still resolve.
  const lookup=async()=>{
   if(removeGuard){
    const response=await box.fetch(origin+'/v1/audio/voices')
    checkStage()
    const data=await response.json()
    checkStage()
    check(data.voices[0].id===voice,'proof')
   }
   return crypto.subtle.digest('SHA-256',new TextEncoder().encode(origin))
  }
  const hash=await Promise.race([lookup(),deadline])
  checkStage()
  check(gate(),'gate')
  // A verified guard stays installed between modes until teardown.
  removeGuard=null
  const tag=Array.from(new Uint8Array(hash).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('')
  s.voice=local?{id:'local::'+voice,lang:'en'}:{id:'compatible::@'+tag+':'+voice,lang:'mul'}
  set('system.enabled',false);set('cacheAudio',false)
  set('compatible.enabled',false);set('local.enabled',false)
  set('compatible.baseURL',origin);set('compatible.model','cache-model-a');set('compatible.voices',voice)
  set('local.baseURL',origin);set('local.engine','kokoro');set('local.voice',voice)
  set(local?'local.enabled':'compatible.enabled',true)
  for(const [key,value] of Object.entries({sentence:true,word:true,wordColor:'#ff0000',sentenceColor:'#00ff00',wordAlpha:50,sentenceAlpha:20}))set('highlight.'+key,value)
  for(const [key,value] of Object.entries({skipEpubFootnotes:false,skipEpubFootnoteMarkers:false,prefetchCustom:true,prefetchSentences:1,prefetchRequests:1,globalSpeed:true,speedPercent:[516,518].includes(s.issue)?50:100,readingLine:50,defaultAutoScroll:true,playerLayout:s.issue===517?'B':'top',autoScrollMode:s.issue===516?'line':'sentence',sentenceDelayEnabled:s.issue===526,sentenceDelayMs:4000,defaultVoice:JSON.stringify(s.voice),memory:JSON.stringify({voice:s.voice})}))set('readAloud.'+key,value)
  s.safe=()=>s.gates()&&s.bound()&&!s.bad&&!get('system.enabled')&&!get('webdav.enabled')&&get('readAloud.volume')===0&&get('local.enabled')===local&&get('compatible.enabled')===!local&&JSON.parse(get('readAloud.memory')).voice.id===s.voice.id
  o.ok=s.safe();o.local=local;o.bad=s.bad
 }catch(e){
  o.error=e.message
  if(removeGuard&&s.unbind===removeGuard&&s.bound())removeGuard()
  controller?.abort()
 }finally{
  if(release&&s.release===release)s.release=null
  clearTimeout(timer)
  controller=null
 }
 return JSON.stringify(o)
})()
