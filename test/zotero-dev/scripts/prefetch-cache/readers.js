(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
if(R.length||!get('readAloud.memory')?.includes('local::af_bella'))throw Error("baseline")
W.restore()
await sleep(350)
const first=Z.Items.get(A.item)
if(first.key!==A.key)throw Error("fixture")
const copy=await Z.Attachments.importFromFile({file:Z.File.pathToFile(await first.getFilePathAsync()),libraryID:first.libraryID,title:"OpenReader duplicate smoke"})
S.pair=[first.id,copy.id]
for(const id of S.pair){
 const r=await Promise.race([Z.Reader.open(id),sleep(5500)])
 for(let i=0;i<45&&!r?._internalReader?._readAloudManager;i++)await sleep(100)
 if(!r?._internalReader?._readAloudManager)throw Error("reader timeout")
}
await sleep(800)
return JSON.stringify([S.pair,R.map(r=>[r.itemID,r.tabID,r._internalReader._readAloudManager.active]),get('readAloud.defaultVoice'),get('cacheAudio'),get('readAloud.globalSpeed')])
})()
