(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const [a,r]=S.pair.map(id=>R.find(x=>x.itemID===id)),m=r._internalReader._readAloudManager,eng=async()=> (await diag('engine')).readers, sample=async()=> (await eng()).map(({session:s,audio,stats,hooks})=>[s?.voice,s?.paused,s?.currentIndex,s?.playbackTime,s?.store?.clips,audio?.state,stats?.fallbacks,Object.values(hooks).every(Boolean)])
if(!get('cacheAudio')||!get('readAloud.memory').includes('local::af_bella')) throw Error("setup")
let out=[]
try{
for(const x of [a,r]){
 W.Zotero_Tabs.select(x.tabID)
 await sleep(180)
 x._internalReader.toggleReadAloudPopup(true)
 await sleep(660)
 out.push([Date.now(),await sample()])
}
await sleep(1850)
out.push(await sample())
await sleep(500)
out.push(await sample())
}finally{m.pause();a._internalReader._readAloudManager.pause()}
return JSON.stringify(out)
})()
