(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const [a,r]=S.pair.map(id=>R.find(x=>x.itemID===id)),m=r._internalReader._readAloudManager,eng=async()=> (await diag('engine')).readers, sample=async()=> (await eng()).map(({session:s,audio,stats,hooks})=>[s?.voice,s?.paused,s?.currentIndex,s?.playbackTime,s?.store?.clips,audio?.state,stats?.fallbacks,Object.values(hooks).every(Boolean)])
const last=r._internalReader._readAloudSegments.segments.length-1
const read=async()=>{const s=(await eng())[1].session;return [s.position,s.currentIndex,s.paused,s.playing,s.playbackTime,s.notices.starts,(await diag("pluginPlayer")).readers[1].state.playing]}
try{
Components.utils.waiveXrays(m).repositionTo(last)
await sleep(450)
const out=[await read()]
for(let i=0;i<80&&!m.paused;i++)await sleep(100)
if(!m.paused)throw Error("completion timeout")
out.push(await read())
m.skipBack("sentence")
await sleep(800)
out.push(await read())
m.play()
await sleep(430)
out.push(await read())
return JSON.stringify(out)
}finally{m.pause()}
})()
