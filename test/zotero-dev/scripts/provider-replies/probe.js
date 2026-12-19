(async()=>{const Z=Zotero,D=Z.ZoteroTTS.diagnostics,W=Z.getMainWindow(),S=Z.ZoteroTTSRun.state,P=Z.Prefs,b='zotero-tts.',get=k=>P.get(b+k),set=(k,v)=>P.set(b+k,v),sleep=t=>Z.Promise.delay(t),diag=async(k,...a)=>JSON.parse(await D[k](...a)),R=Z.Reader._readers;
const A=Z.ZoteroTTSRun.params;
if((await diag("positionSync")).folder||get("readAloud.volume")||get("zotero-standard.enabled")||get("zotero-premium.enabled"))throw Error("isolation");
if(!/^http:\/\/127\.0\.0\.1:\d+$/.test(A.url)||['officialKey','headers','apiKey','enabled'].some(k=>get('compatible.'+k)))throw Error("not clean")
const old=['baseURL','model'].map(k=>['compatible.'+k,get('compatible.'+k),Services.prefs.prefHasUserValue('extensions.zotero.'+b+'compatible.'+k)])
let win
try{
set('compatible.baseURL',A.url)
set('compatible.model','tts-1')
Z.Utilities.Internal.openPreferences('zotero-tts-pane')
await sleep(1100)
win=Services.wm.getMostRecentWindow('zotero:pref')
await win.Zotero_Preferences.navigateToPane('zotero-tts-pane')
await sleep(800)
const el=k=>win.document.getElementById('ztts-'+k+'-compatible'),out=[]
for(let i=0;i<2;i++){
 el('test').click()
 await sleep(1200)
 out.push([el('test-result').textContent,get('compatible.enabled')])
}
return JSON.stringify(out)
}finally{
win?.close()
await sleep(500)
for(const [k,v,u] of old)u?set(k,v):P.clear(b+k)
}
})()
