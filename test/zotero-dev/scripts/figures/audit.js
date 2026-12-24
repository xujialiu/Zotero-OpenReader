(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const lines=(await Zotero.Debug.get()).split('\n')
const plugin=lines.filter(x=>/\[zotero-tts\]|zotero-tts\.js/.test(x))
const safe=x=>/apiKey|headers|password|bearer|authorization/i.test(x)?'redacted':x.slice(0,150)
const errs=Zotero.getErrors().map(String).filter(x=>!s.errors.includes(x))
const sync=JSON.parse(await d.positionSync())
Zotero.Debug.setStore(s.debug)
return JSON.stringify({prefs:Object.keys(s.snapshot).length,mismatch:Object.keys(s.snapshot).filter(k=>s.flag(k)!==s.snapshot[k][1]||s.get(k)!==s.snapshot[k][0]),volume:[s.get('zotero-tts.readAloud.volume'),s.flag('zotero-tts.readAloud.volume')],folder:[sync.folder,s.flag('zotero-tts.webdav.enabled'),sync.transport.running,sync.shared.transport.running],bounds:s.bounds(),debug:Zotero.Debug.storing,rows:JSON.parse(await d.position()).database.rows,voices:Object.keys(JSON.parse(await d.documentVoices()).records),readers:Zotero.Reader._readers.length,settings:!!Services.wm.getMostRecentWindow('zotero:pref'),dead:lines.filter(x=>/dead object/i.test(x)).length,plugin:plugin.length,issues:plugin.filter(x=>/error|fail|warn|exception|zotero-tts\.js/i.test(x)).slice(0,5).map(safe),errors:errs.map(safe)})
})()
