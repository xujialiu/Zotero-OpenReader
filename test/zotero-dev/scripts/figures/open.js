(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
w.restore()
s.r=await Zotero.Reader.open(s.items[p.format].id)
for(let n=0;n<65&&!s.r._internalReader?._readAloudManager;n++)await wait(100)
const i=s.r._internalReader,m=i._readAloudManager
s.list=()=>{const a=[];for(let j=0;j<m._allVoices.length;j++){const id=m._allVoices[j].id;if(id?.includes('::'))a.push(id)}return a}
await wait(800)
return JSON.stringify([s.bounds(),s.list().slice(0,4),s.list().length,m.selectedVoiceID,JSON.parse(await d.readAloudMemory()).memory,!!i._sdt,i._enableReadAloud])
})()
