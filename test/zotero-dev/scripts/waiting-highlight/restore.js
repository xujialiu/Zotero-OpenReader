(async()=>{
 const z=Zotero,a=z.ZoteroTTSRun.state.wait408,w=z.getMainWindow()
 if(z.Reader._readers.length||await a.rows()!==a.initial)throw Error("Close and erase fixtures first")
 const restore=k=>{
 const [value,user]=a.prefs[k]
 if(user)a.set(k,value)
 else Services.prefs.clearUserPref("extensions.zotero."+a.key(k))
 }
 const last=["readAloud.volume","webdav.enabled","readAloud.memory"]
 for(let k of a.keys)if(!last.includes(k))restore(k)
 for(let k of last)restore(k)
 w.Zotero_Tabs.select(a.before[5]);w.minimize()
 await a.sleep(850)
 a.diff=()=>Object.fromEntries(a.keys.map(k=>[k,JSON.stringify(a.prefs[k])===JSON.stringify(a.read(k))]))
 return JSON.stringify({equal:a.diff(),changed:a.keys.filter(k=>!a.diff()[k]),bounds:a.bounds(),sync:await a.sync(),volume:a.read("readAloud.volume"),rows:await a.rows(),items:a.items.filter(id=>z.Items.get(id)),settings:!!Services.wm.getMostRecentWindow("zotero:pref")})
})()
