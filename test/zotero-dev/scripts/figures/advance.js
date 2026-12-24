(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,m=r._internalReader._readAloudManager
const read=async()=>JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID).session
const out=[]
const capture=async()=>{const a=await read();out.push([a.position,m.segments[a.position]?.text,a.playing,a.playbackTime])}
m.repositionTo(7)
await wait(100);await capture()
m.skipBack('sentence')
await wait(100);await capture()
if(m.paused)m.togglePaused()
for(let n=0;n<60&&!(await read()).playing;n++)await wait(40);await capture()
await wait(510);await capture()
if(!m.paused)m.togglePaused()
return JSON.stringify(out)
})()
