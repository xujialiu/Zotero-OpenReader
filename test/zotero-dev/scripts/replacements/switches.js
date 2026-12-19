(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
const doc='documentReplacements.user/'+Z.Items.get(S.pair[1]).key
const old=["readAloud.replacements","readAloud.globalReplacementsEnabled","readAloud.documentReplacementsEnabled",doc,"documentReplacementsChanged"].map(k=>[k,get(k),Services.prefs.prefHasUserValue("extensions.zotero."+b+k)])
try{
const row=(text,readAs,mode="exact")=>({text,readAs,mode,matchCase:true})
set("readAloud.replacements",JSON.stringify([row("Dr","Doctor"),row("S(t)","Stree$1","regex")]))
set(doc,JSON.stringify({rows:[row("Dr","Drive")],ts:Date.now()}))
set("documentReplacementsChanged",(get("documentReplacementsChanged")||0)+1)
const out=[]
for(const [g,d] of [[true,true],[true,false],[false,true],[false,false],[true,true]]){
 set("readAloud.globalReplacementsEnabled",g)
 set("readAloud.documentReplacementsEnabled",d)
 out.push((await diag("replacementsPreview","Dr St",1)).speech)
}
return JSON.stringify([out,(await diag("replacements")).runner])
}finally{for(const [k,v,u] of old)u?set(k,v):P.clear(b+k)}
})()
