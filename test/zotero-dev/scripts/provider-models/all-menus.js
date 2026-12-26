(async () => {
  try {
    const s=Zotero.ZoteroTTSRun.state.models;
    const pane=()=>Services.wm.getMostRecentWindow("zotero:pref");
    const w=pane(), el=id=>w.document.getElementById("ztts-"+id);
    await w.Zotero_Preferences.navigateToPane("zotero-tts-pane");
    const pause=ms=>Zotero.Promise.delay(ms);
    await pause(200);
    for(const k of ["fish","openrouter"]){
      const retry=el(k+"-model-retry");
      if(retry && !retry.hidden)retry.click();
    }
    for(let i=0;i<120;i++){
      if(["fish","openrouter"].every(k=>el(k+"-model-status")?.hidden && el(k+"-model").itemCount>1))break;
      await pause(100);
    }
    const fish=el("fish-model"), router=el("openrouter-model"), mimo=el("mimo-model");
    const items=m=>Array.from(m.querySelectorAll("menuitem"),e=>[e.value,e.label]);
    const state=m=>[m.value,m.shadowRoot.textContent.trim(),m.disabled];
    const status=k=>[el(k+"-model-status").hidden,el(k+"-model-status").textContent,el(k+"-model-retry").hidden];
    const out={fish:items(fish),initial:state(fish),discovery:status("fish"),
      mimo:[state(mimo),status("mimo")],router:[state(router),status("openrouter"),router.itemCount,items(router).slice(0,5)]};
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
