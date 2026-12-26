(async () => {
  try {
    const s=Zotero.ZoteroTTSRun.state.models, w=Services.wm.getMostRecentWindow("zotero:pref");
    const el=id=>w.document.getElementById("ztts-"+id), f=id=>el("openrouter-fish-"+id);
    const menu=el("openrouter-model"), field=f("model-ids"), box=f("library"), manual=f("include-manual");
    const pref=k=>s.read("openrouter."+k)[0], pause=ms=>Zotero.Promise.delay(ms);
    const fish="fish-audio/s3-pro:free", link="https://fish.audio/m/"+s.speaker.id+"/";
    const items=()=>Array.from(menu.querySelectorAll("menuitem"));
    async function choose(id){
      const item=items().find(x=>x.value===id);
      if(!item || menu.disabled)throw Error("Unavailable model "+id);
      item.doCommand();
      await pause(200);
      if(pref("model")!==id)throw Error("Model did not persist");
    }
    async function enter(){
      if(!manual.checked)manual.click();
      await pause(100);
      if(!manual.checked || field.disabled || field.readOnly)throw Error("Manual not editable");
      field.value=link;
      for(const type of ["input","change"])field.dispatchEvent(new w.Event(type,{bubbles:true}));
      await pause(350);
    }
    function restore(){
      for(const k of s.fishKeys){
        const [v,user]=s.before[k];
        if(user)Zotero.Prefs.set("zotero-tts."+k,v);
        else Services.prefs.clearUserPref("extensions.zotero.zotero-tts."+k);
      }
    }
    if(pref("apiKey") || pref("enabled") || pref("voices"))throw Error("Unexpected fixture");
    const visible=()=>Array.from(box.children,e=>e.getBoundingClientRect().height>0);
    const state=()=>[pref("model"),visible(),f("include-official").checked,f("include-own").disabled,
      manual.checked,field.disabled,field.value===link,pref("voices")===link,pref("includeManual")];
    try{
      await choose(fish);
      const out={afterModel:menu.parentNode.nextElementSibling===box,initial:state(),
        labels:["official","own","manual"].map(k=>f("include-"+k).label)};
      await enter();
      out.saved=state();
      await choose("");
      out.all=state();
      await choose(items().find(x=>x.value && !x.value.startsWith("fish-audio/")).value);
      out.other=state();
      await choose(fish);
      out.back=state();
      return JSON.stringify(out);
    } finally {restore()}
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
