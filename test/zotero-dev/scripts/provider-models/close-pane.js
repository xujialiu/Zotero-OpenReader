(async () => {
  try {
    const pane = () => Services.wm.getMostRecentWindow("zotero:pref");
    pane()?.close();
    for (let i=0;i<50 && pane();i++) await Zotero.Promise.delay(100);
    return JSON.stringify({closed:!pane(), running:JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync()).transport.running});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
