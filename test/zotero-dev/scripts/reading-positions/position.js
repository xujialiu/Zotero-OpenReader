(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const [a,r]=S.pair.map(id=>R.find(x=>x.itemID===id)),m=r._internalReader._readAloudManager,eng=async()=> (await diag('engine')).readers, sample=async()=> (await eng()).map(({session:s,audio,stats,hooks})=>[s?.voice,s?.paused,s?.currentIndex,s?.playbackTime,s?.store?.clips,audio?.state,stats?.fallbacks,Object.values(hooks).every(Boolean)])
const read=async()=>{let p=await diag('position');return [p.database.rows,p.store.queued,p.store.lastError,p.readers[1].stored]}
const out=[await read()]
m.play()
await sleep(110)
m.pause()
m.skipBack("sentence")
out.push((await eng())[1].session.position)
r._internalReader.toggleReadAloudPopup(false)
await sleep(1100)
out.push(await read())
return JSON.stringify(out)
})()
