(async()=>{
 const z=Zotero,w=z.getMainWindow(),state=z.ZoteroTTSRun.state
 if(state.wait408||z.Reader._readers.length) throw Error("Need unused disposable instance")
 const a=state.wait408={},p=z.Prefs
 a.key=k=>k.startsWith("reader.")?k:"zotero-tts."+k
 a.read=k=>[p.get(a.key(k)),Services.prefs.prefHasUserValue("extensions.zotero."+a.key(k))]
 a.set=(k,v)=>p.set(a.key(k),v)
 a.providers="compatible azure mimo cloudflare speechify fish fishspeech local system zotero-standard zotero-premium".split(" ").map(x=>x+".enabled")
 a.keys=["webdav.enabled","readAloud.volume",...a.providers,..."compatible.officialKey compatible.apiKey compatible.headers compatible.baseURL compatible.model compatible.voices local.baseURL local.voice local.engine local.headers highlight.word highlight.sentence highlight.sentenceColor highlight.sentenceAlpha highlight.wordAlpha highlight.wordColor readAloud.prefetchCustom readAloud.prefetchSentences readAloud.prefetchRequests readAloud.sentenceDelayMs readAloud.sentenceDelayEnabled readAloud.paragraphDelayMs readAloud.paragraphDelayEnabled readAloud.speedPercent reader.readAloudVoices readAloud.memory".split(" ")]
 a.prefs=Object.fromEntries(a.keys.map(k=>[k,a.read(k)]))
 a.sync=async()=>{let x=JSON.parse(await z.ZoteroTTS.diagnostics.positionSync());return [x.folder,x.transport.running,x.shared.transport.running]}
 if((await a.sync()).some(Boolean)) throw Error("Check WebDAV")
 a.bounds=()=>[w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState,w.Zotero_Tabs.selectedID]
 a.before=a.bounds()
 a.debug=z.Debug.storing
 a.errors=z.getErrors().map(String)
 a.start=Date.now()
 z.Debug.setStore(true)
 w.minimize()
 a.set("webdav.enabled",false)
 a.set("readAloud.volume",0)
 a.rows=async()=>JSON.parse(await z.ZoteroTTS.diagnostics.position()).database.rows
 a.initial=await a.rows()
 a.items=[]
 return JSON.stringify({before:a.before,settings:Services.wm.getMostRecentWindow("zotero:pref")!=null,errors:a.errors.filter(x=>/TypeError|dead object|zotero-tts/i.test(x)).map(x=>x.slice(0,85)),debug:a.debug,rows:a.initial,sync:await a.sync(),volume:a.prefs["readAloud.volume"],enabled:a.providers.filter(k=>a.prefs[k][0]),memory:a.read("readAloud.memory")[0],startup:JSON.parse(z.ZoteroTTS.diagnostics.startup()).failed})
})()
