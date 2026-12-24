(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const pref=Services.wm.getMostRecentWindow('zotero:pref')
s.get=k=>Zotero.Prefs.get(k)
s.flag=k=>Services.prefs.prefHasUserValue('extensions.zotero.'+k)
s.snapshot={}
s.save=k=>s.snapshot[k]??=[s.get(k),s.flag(k)]
const keys=['webdav.enabled','cacheAudio','readAloud.volume','readAloud.memory','readAloud.defaultVoice',
...['Pdf','Epub'].flatMap(f=>['Tables','Figures','Footnotes','FootnoteMarkers'].map(x=>'readAloud.skip'+f+x)),
...'mimo compatible azure cloudflare speechify fish fishspeech local system zotero-standard zotero-premium'.split(' ').map(x=>x+'.enabled'),
...'baseURL model voices apiKey headers'.split(' ').map(x=>'compatible.'+x)]
for(const k of keys)s.save('zotero-tts.'+k)
s.save('reader.readAloudVoices')
s.bounds=()=>[w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState,w.Zotero_Tabs.selectedID]
s.before=s.bounds()
s.errors=Zotero.getErrors().map(String)
s.debug=Zotero.Debug.storing
const sync=JSON.parse(await d.positionSync())
if(sync.folder||sync.transport.running||sync.shared.transport.running||Zotero.Reader._readers.length)throw Error('busy')
Zotero.Debug.setStore(true)
pref?.close()
await wait(300)
return JSON.stringify({bounds:s.before,settings:!!pref,closed:!Services.wm.getMostRecentWindow('zotero:pref'),debug:s.debug,errors:s.errors.map(x=>x.slice(0,90)),rows:JSON.parse(await d.position()).database.rows,voices:await d.documentVoices(),prefs:Object.entries(s.snapshot).slice(0,24).map(([k,[v,f]])=>[k,k.includes('memory')?!!v:v,f])})
})()
