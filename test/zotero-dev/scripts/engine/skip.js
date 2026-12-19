(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const [a,r]=S.pair.map(id=>R.find(x=>x.itemID===id)),m=r._internalReader._readAloudManager,eng=async()=> (await diag('engine')).readers, sample=async()=> (await eng()).map(({session:s,audio,stats,hooks})=>[s?.voice,s?.paused,s?.currentIndex,s?.playbackTime,s?.store?.clips,audio?.state,stats?.fallbacks,Object.values(hooks).every(Boolean)])
const out=[]
r._iframeWindow.document.notifyUserGestureActivation()
try{
m.skipAhead("sentence")
m.play()
for(const ms of [220,500,320]){
 await sleep(ms)
 out.push((await sample())[1])
}
out.push((await diag("highlight"))[1].views[0])
}finally{m.pause()}
return JSON.stringify(out)
})()
