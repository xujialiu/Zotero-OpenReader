(async () => {
  try {
    const d = JSON.parse(Zotero.ZoteroTTS.diagnostics.startup());
    return JSON.stringify({version:d.version, steps:Object.keys(d.steps).length, failed:d.failed,
      states:[...new Set(Object.values(d.steps).map(x=>x.status ?? x.ok ?? x))]});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
