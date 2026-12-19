(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const old=["readAloud.favoriteVoices","readAloud.speedPercent"].map(k=>[k,get(k),Services.prefs.prefHasUserValue("extensions.zotero."+b+k)])
try{
set("readAloud.favoriteVoices",'["local::af_bella"]')
set("readAloud.speedPercent",125)
await sleep(600)
return JSON.stringify((await diag("pluginPlayer")).readers.map(({ready,state:s})=>[ready,s.voice,s.favorites,s.speed,s.playing,s.volume,s.error]))
}finally{for(const [k,v,u] of old)u?set(k,v):P.clear(b+k)}
})()
