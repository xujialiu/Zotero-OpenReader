(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader,m=i._readAloudManager
if(!s.listed||s.get('zotero-tts.compatible.baseURL')!==p.url||s.get('zotero-tts.readAloud.volume')!==0)throw Error('unsafe')
r._iframeWindow.document.notifyUserGestureActivation()
if(m.active)m.togglePaused();else i.toggleReadAloudPopup(true)
for(let n=0;n<64&&(!m.active||!m.selectedVoiceID||!m.segments?.length);n++)await wait(100)
if(m.selectedVoiceID!==s.voice){i.toggleReadAloudPopup(false);throw Error('voice')}
const clock=async()=>JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID)
await wait(200)
const a=await clock()
await wait(510)
const b=await clock()
if(!m.paused)m.togglePaused()
return JSON.stringify([m.active,m.paused,m.selectedVoiceID,m.segments?.length,a?.audio?.state,a?.session?.playbackTime,b?.session?.playbackTime,JSON.stringify(m.segments?.[0])?.slice(0,400)])
})()
