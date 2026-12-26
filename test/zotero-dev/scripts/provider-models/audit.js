(async () => {
  try {
    const s = Zotero.ZoteroTTSRun.state.models, k = "openrouter.model";
    const errors = Zotero.getErrors().map(String).filter(x=>!s.errors.includes(x));
    return JSON.stringify([s.before[k],s.read(k),Services.prefs.getDefaultBranch("").getStringPref("extensions.zotero.zotero-tts."+k,"absent"),
      errors.filter(x=>x.includes("openrouter: listing")).length,errors.filter(x=>x.includes("fish: listing")).length,
      errors.filter(x=>!x.includes("listing voices")).map(x=>x.slice(-160))]);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
