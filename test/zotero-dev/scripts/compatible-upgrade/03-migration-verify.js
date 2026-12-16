(async()=>{
  const s=Zotero.ZoteroTTSRun.state;
  s.gate=async()=>{
    const d=Zotero.ZoteroTTS.diagnostics;
    const a=JSON.parse(d.startup());
    if(a.version!=='1.17.8-beta2'||!a.steps.every(x=>x.ok)||a.failed.length) throw Error('startup');
    const notice=Zotero.getMainWindow().document.getElementById('ztts-compatible-notice');
    const opacity=notice?.style.opacity;
    const folder=JSON.parse(await d.positionSync()).folder;
    if(folder!==false) throw Error('folder');
    const {completed,report}=JSON.parse(await d.compatibleMigration());
    return {version:a.version,steps:a.steps.length,failed:a.failed,folder,completed,report,opacity,
      visible:s.visible>0,message:notice?.textContent==='Kept OpenAI under OpenAI Compatible. Some documents may need a new voice.',
      requests:s.requests,rows:JSON.parse(await d.position()).database.rows,untouched:s.untouched()};
  };
  const result=await s.gate();
  const val=n=>s.readEntry(n).value,c=n=>val('compatible.'+n);
  const choice=JSON.parse(val('readAloud.defaultVoice')),doc=JSON.parse(val('documentVoices.user/TEST0306'));
  const fav=JSON.parse(val('readAloud.favoriteVoices'));
  s.saved=s.snapshot();
  return JSON.stringify({...result,enabled:c('enabled'),address:c('baseURL')==='https://api.openai.com',
    transferred:c('apiKey')===s.official,flag:c('officialKey'),model:c('model')==='gpt-4o-mini-tts',
    voices:c('voices')==='alloy',empty:c('headers')==='',oldGone:Object.keys(s.raw)
      .filter(n=>n.startsWith('openai-official.')).every(n=>!s.readEntry(n).user),
    scoped:/^compatible::@.+:alloy$/.test(choice.id),mul:choice.lang==='mul'&&doc.voice.lang==='mul',
    unavailable:doc.voice.id==='compatible::@unavailable:alloy',manual:doc.manual,time:doc.ts,
    favorites:fav.length===2&&new Set(fav).size===2&&fav.includes(choice.id)&&fav.includes(doc.voice.id)});
})()
