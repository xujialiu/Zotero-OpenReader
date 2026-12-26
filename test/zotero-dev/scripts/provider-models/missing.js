(async () => {
  try {
    const doc = Services.wm.getMostRecentWindow("zotero:pref").document;
    const el = id => doc.getElementById("ztts-"+id);
    if (doc.querySelector('[preference$=".mimo.apiKey"]').value) throw Error("configured");
    el("enable-mimo").click();
    await Zotero.Promise.delay(500);
    const notice = el("notice");
    try {
      return JSON.stringify({enabled:Zotero.Prefs.get("zotero-tts.mimo.enabled"),
        result:el("test-result-mimo").textContent, notice:notice?.querySelector("div")?.textContent});
    } finally { if (notice?.open) notice.close(); }
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
