(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
s.set('readAloud.defaultVoice',JSON.stringify({id:s.voice,lang:'mul'}))
const a=JSON.parse(await d.defaultVoice())
s.listed=a.rows.length>0&&a.memory.voice.id===s.voice
return JSON.stringify([a.rows,s.listed,s.get('zotero-tts.readAloud.volume'),JSON.parse(await d.positionSync()).folder])
})()
