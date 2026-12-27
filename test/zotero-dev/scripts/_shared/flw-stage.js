(async()=>{
 const {state,params}=Zotero.ZoteroTTSRun,s=state.highlightCase,{check,get,set}=s,o={}
 try{
  check(!s.reader()&&s.gates()&&!get('webdav.enabled')&&!get('readAloud.volume')&&!get('local.headers'),'gate')
  check(Number.isInteger(params.stubPort)&&params.stubPort>1024&&params.stubPort<65536,'port')
  const origin='http://127.0.0.1:'+params.stubPort,voice='af_bella',local=params.mode!=='compatible'
  if(!s.unbind){
   const box=Cu.getGlobalForObject(Zotero.ZoteroTTS.startup),old=box.fetch
   const guard=async(input,init={})=>{
    const url=String(input),method=init.method||'GET'
    const list=url===origin+'/v1/audio/voices'&&method==='GET'
    const say=[origin+'/v1/audio/speech',origin+'/dev/captioned_speech'].includes(url)&&method==='POST'&&JSON.parse(init.body).voice===voice
    if(!list&&!say){s.bad++;throw Error('denied')}
    s.calls.push([url.slice(origin.length)])
    return Zotero.getMainWindow().fetch(url,{method,redirect:'error',credentials:'omit',...(say?{body:String(init.body),headers:{'Content-Type':'application/json'}}:{})})
   }
   box.fetch=guard
   s.bound=()=>box.fetch===guard
   s.unbind=()=>{check(s.bound(),'ownership');box.fetch=old;check(box.fetch===old,'restore');s.restored.push('fetch');s.unbind=null}
   check(s.bound()&&(await (await box.fetch(origin+'/v1/audio/voices')).json()).voices[0].id===voice,'proof')
  }
  const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(origin))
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
 }catch(e){o.error=e.message}
 return JSON.stringify(o)
})()
