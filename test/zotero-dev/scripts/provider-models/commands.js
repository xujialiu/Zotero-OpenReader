(async () => {
  try {
    const s = Zotero.ZoteroTTSRun.state.models;
    const doc = Services.wm.getMostRecentWindow("zotero:pref").document;
    const out = [];
    for (const p of ["openrouter","fish"]) {
      const k = p+".enabled", model = p+".model";
      const get = () => doc.getElementById("ztts-"+p+"-model");
      const key = doc.querySelector('[preference$=".'+p+'.apiKey"]');
      if (key.value || s.read(k)[0]) throw Error("unexpected fixture");
      try {
        Zotero.Prefs.set("zotero-tts."+k,true);
        await Zotero.Promise.delay(600);
        const items = Array.from(get().querySelectorAll("menuitem"));
        const ids = p==="fish" ? [items.find(x=>x.value!==get().value).value] :
          [items.find(x=>x.value.endsWith(":free")).value,""];
        for (const id of ids) {
          const m = get(), item = Array.from(m.querySelectorAll("menuitem")).find(x=>x.value===id);
          const before = [s.read(k)[0],m.disabled,key.disabled,key.readOnly,s.read(model)[0]];
          if (!m.disabled) item.doCommand();
          await Zotero.Promise.delay(400);
          out.push({p,before,id,pref:s.read(model)[0],value:get().value,label:get().label,
            text:get().shadowRoot?.textContent.trim(),selected:get().selectedItem?.label,enabled:s.read(k)[0],locked:key.disabled||key.readOnly});
        }
      } finally {
        for (const name of [k,model]) {
          const [v,user] = s.before[name];
          if (user) Zotero.Prefs.set("zotero-tts."+name,v);
          else Services.prefs.clearUserPref("extensions.zotero.zotero-tts."+name);
        }
      }
    }
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
