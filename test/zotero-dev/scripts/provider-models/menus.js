(async () => {
  try {
    const w = Services.wm.getMostRecentWindow("zotero:pref");
    await w.Zotero_Preferences.navigateToPane("zotero-tts-pane");
    const el = id => w.document.getElementById("ztts-"+id);
    for (let i=0;i<100 && !el("openrouter-model")?.querySelector("menuitem[value*=':free']");i++)
      await Zotero.Promise.delay(100);
    const out = {};
    for (const p of ["mimo","fish","openrouter"]) {
      const m = el(p+"-model"), status = el(p+"-model-status");
      out[p] = [m.localName,m.namespaceURI,m.label,m.disabled,status.hidden,status.textContent,
        Array.from(m.querySelectorAll("menuitem"),x=>[x.value,x.label])];
    }
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
