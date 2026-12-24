(async()=>{
 const a=Zotero.ZoteroTTSRun.state.wait408,k="readAloud.defaultVoice"
 if(!a.prefs[k]){a.prefs[k]=a.read(k);a.keys.unshift(k)}
 a.set(k,JSON.stringify({id:"local::af_fake",lang:"en"}))
 const x=JSON.parse(await Zotero.ZoteroTTS.diagnostics.defaultVoice())
 return JSON.stringify([x.memory,x.rows,x.problems])
})()
