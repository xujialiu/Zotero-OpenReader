(async () => {
  try {
    const doc=Services.wm.getMostRecentWindow("zotero:pref").document;
    const el=k=>doc.getElementById("ztts-openrouter-model"+k);
    return JSON.stringify([el("").itemCount,el("").label,el("").disabled,el("-status").textContent,el("-retry").hidden]);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
