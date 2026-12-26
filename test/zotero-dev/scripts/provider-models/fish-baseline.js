(async () => {
  try {
    const s=Zotero.ZoteroTTSRun.state.models;
    s.fishKeys=["enabled","apiKey","model","voices","includeOfficial","includeOwn","includeManual"].map(k=>"openrouter."+k);
    for(const k of s.fishKeys)s.before[k]=s.read(k);
    return JSON.stringify({user:s.fishKeys.map(k=>s.before[k][1]),configured:!!s.before["openrouter.apiKey"][0],
      running:JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync()).transport.running});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
