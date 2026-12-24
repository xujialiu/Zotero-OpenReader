(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(p.url))throw Error('loopback only')
s.set=(k,v)=>{k='zotero-tts.'+k;s.save(k);Zotero.Prefs.set(k,v)}
for(const f of ['Pdf','Epub']){
 const k='zotero-tts.readAloud.skip'+f+'Figures'
 s.snapshot[k]=[s.get(k),s.flag(k)]
}
for(const k of Object.keys(s.snapshot))if(k.endsWith('.enabled')&&s.get(k))s.set(k.slice(11),false)
for(const [k,v] of Object.entries({baseURL:p.url,voices:'alloy',model:'tts-1',headers:'',apiKey:'fixture',enabled:true}))s.set('compatible.'+k,v)
s.set('cacheAudio',false)
for(const k of ['sentence','paragraph'])s.set('readAloud.'+k+'DelayEnabled',false)
const digest=await w.crypto.subtle.digest('SHA-256',new w.TextEncoder().encode(p.url))
s.voice='compatible::@'+Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,'0')).join('').slice(0,24)+':alloy'
s.set('readAloud.memory',JSON.stringify({voice:{id:s.voice,lang:'mul'}}))
s.set('readAloud.defaultVoice',s.voice)
s.items={}
for(const f of ['pdf','epub'])s.items[f]=await Zotero.Attachments.importFromFile({file:p[f],libraryID:Zotero.Libraries.userLibraryID,title:'Figure test '+f})
await wait(300)
return JSON.stringify([s.get('zotero-tts.compatible.baseURL'),s.get('zotero-tts.system.enabled'),s.voice,await d.readAloudMemory(),await d.defaultVoice(),Object.values(s.items).map(i=>i.key)])
})()
