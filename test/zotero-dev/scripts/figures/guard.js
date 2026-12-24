(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top')
const pane=()=>Services.wm.getMostRecentWindow('zotero:pref')
for(let n=0;n<45&&!pane()?.Zotero_Preferences?.navigateToPane;n++)await wait(100)
await wait(350)
const a=pane(),doc=a.document
await a.Zotero_Preferences.navigateToPane('zotero-tts-pane')
await wait(600)
const check=f=>doc.getElementById('ztts-skip-'+f+'-figures'),m=s.r._internalReader._readAloudManager
const read=async()=>[...['pdf','epub'].map(f=>[check(f).checked,s.get('zotero-tts.readAloud.skip'+(f==='pdf'?'Pdf':'Epub')+'Figures')]),m.active,m.paused,JSON.parse(await d.players()).before.find(x=>x.itemID===s.r.itemID)?.popupOpen]
const out=[await read()]
try{
for(const n of [1,0]){
 check(p.format).click()
 await wait(180)
 const buttons=doc.querySelectorAll('#ztts-notice button')
 out.push(Array.from(buttons,x=>x.textContent))
 if(buttons.length!==2)break
 buttons[n].click()
 await wait(430)
 out.push(await read())
}
return JSON.stringify(out)
}finally{a.close()}
})()
