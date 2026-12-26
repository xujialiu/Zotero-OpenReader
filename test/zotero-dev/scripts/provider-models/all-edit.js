(async () => {
  try {
    const s=Zotero.ZoteroTTSRun.state.models;
    const pane=()=>Services.wm.getMostRecentWindow("zotero:pref"), w=pane();
    const fish=w.document.getElementById("ztts-fish-model");
    const input=win=>win.document.getElementById("ztts-compatible-model");
    const field=input(w), delay=ms=>Zotero.Promise.delay(ms);
    const out={options:Array.from(field.list.options,x=>x.value),editable:!field.disabled&&!field.readOnly};
    async function pick(id){
      Array.from(fish.querySelectorAll("menuitem")).find(x=>x.value===id).doCommand();
      await delay(300);
      return [fish.value,fish.shadowRoot.textContent.trim(),s.read("fish.model")[0]];
    }
    async function type(value){
      field.value=value;
      for(const name of ["input","change"])field.dispatchEvent(new w.Event(name,{bubbles:true}));
      await delay(250);
      return [field.value,s.read("compatible.model")[0]];
    }
    try{
      out.all=await pick("All models");
      out.back=await pick(s.before["fish.model"][0]);
      out.aggregate=await type(out.options[0]);
      out.custom=await type("test-server/my-model-v5");
      w.close();
      for(let i=0;i<40&&pane();i++)await delay(100);
      if(pane())throw Error("Old pane still open");
      Zotero.Utilities.Internal.openPreferences("zotero-tts@xujialiu.top");
      for(let i=0;i<50&&!pane()?.Zotero_Preferences;i++)await delay(100);
      await pane().Zotero_Preferences.navigateToPane("zotero-tts-pane");
      await delay(900);
      out.reopened=[input(pane()).value,s.read("compatible.model")[0],pane().document.getElementById("ztts-fish-model").value];
      return JSON.stringify(out);
    }finally{
      for(const k of ["fish.model","compatible.model"]){
        const [v,user]=s.before[k];
        if(user)Zotero.Prefs.set("zotero-tts."+k,v);
        else Services.prefs.clearUserPref("extensions.zotero.zotero-tts."+k);
      }
    }
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
