(async () => {
  try {
    const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    return JSON.stringify({folder:sync.folder, volume:Zotero.Prefs.get("zotero-tts.readAloud.volume"),
      state:Zotero.getMainWindow().windowState, fields:Object.keys(sync)});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
