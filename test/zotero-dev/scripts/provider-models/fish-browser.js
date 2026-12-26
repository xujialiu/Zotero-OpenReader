(async () => {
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
  const col=k=>el("voices-"+k);
  const tier=()=>Array.from(col("tiers").children).find(e=>e.textContent.startsWith("OpenRouter"));
  async function read(all){
    for(let i=0;i<150;i++){
      const count=Number(tier()?.textContent.match(/\((\d+)\)/)?.[1]);
      if(count>0 && (all?count>700:count<=700) && !/Listing/i.test(col("status").textContent))break;
      await pause(100);
    }
    const button=tier();
    if(!button)return {tiers:col("tiers").textContent,status:col("status").textContent};
    button.click();
    const out={tier:button.textContent,locales:col("locales").childElementCount,labels:[]};
    for(let i=0;i<out.locales;i++){
      col("locales").children[i].click();
      const labels=Array.from(col("list").children,e=>e.lastElementChild.textContent);
      for(const label of labels)if(label.includes(s.speaker.name)||label.includes("Default voice"))out.labels.push(label);
    }
    return {...out,labels:out.labels.filter(x=>!all || /S3 Pro/i.test(x)).slice(0,12),examples:out.labels.slice(0,3)};
  }
  try{
    await choose(fish);
    Zotero.Prefs.set("zotero-tts.openrouter.apiKey","public-list-fixture");
    Zotero.Prefs.set("zotero-tts.openrouter.enabled",true);
    await pause(300);
    await enter();
    const out={enabled:pref("enabled"),manual:pref("includeManual"),saved:pref("voices")===link,editable:!field.disabled};
    out.single=await read(false);
    await choose("");
    out.all=await read(true);
    return JSON.stringify(out);
  } finally {restore()}
})()
