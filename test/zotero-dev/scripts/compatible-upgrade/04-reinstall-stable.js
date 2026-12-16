(async()=>{
  const s=Zotero.ZoteroTTSRun.state, result=await s.gate();
  const {labels}=JSON.parse(await Zotero.ZoteroTTS.diagnostics.providerTiers());
  return JSON.stringify({...result,stable:s.saved===s.snapshot(),mimo:labels.mimo,compatible:labels.compatible,
    standalone:!!(labels.openai||labels['openai-official']),marker:s.readEntry('compatibleMigration').value==='done'});
})()
