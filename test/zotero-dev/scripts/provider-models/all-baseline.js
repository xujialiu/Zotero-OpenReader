(async () => {
  try {
    const s=Zotero.ZoteroTTSRun.state.models;
    s.before["compatible.model"]=s.read("compatible.model");
    return JSON.stringify({fish:s.before["fish.model"],compatible:s.before["compatible.model"],
      configured:!!s.read("compatible.apiKey")[0],running:JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync()).transport.running});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
