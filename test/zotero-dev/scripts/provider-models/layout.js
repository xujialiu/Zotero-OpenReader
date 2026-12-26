(async () => {
  try {
    const w = Services.wm.getMostRecentWindow("zotero:pref"), doc=w.document;
    await w.Zotero_Preferences.navigateToPane("zotero-tts-pane");
    const ids=["fish","openrouter","mimo"];
    const menu=k=>doc.getElementById("ztts-"+k+"-model");
    for(let i=0;i<80 && !(menu("openrouter")?.itemCount>1);i++) await Zotero.Promise.delay(100);
    const fields=ids.flatMap(k=>[doc.querySelector('[preference$=".'+k+'.apiKey"]'),menu(k)])
      .concat(doc.querySelector('[preference$=".mimo.voices"]'));
    const boxes=()=>fields.map(e=>{const r=e.getBoundingClientRect();return [r.x,r.right,r.width,r.height]});
    const out={window:[w.innerWidth,w.innerHeight,w.devicePixelRatio],count:menu("openrouter").itemCount,
      disabled:menu("mimo").disabled,hint:doc.getElementById("ztts-mimo-model-status").getBoundingClientRect().height,
      initial:boxes()};
    const undo=[];
    function attr(e,k,v){
      const old=e.getAttribute(k);
      undo.unshift(()=>old===null?e.removeAttribute(k):e.setAttribute(k,old));
      if(v===null)e.removeAttribute(k);else e.setAttribute(k,v);
    }
    try {
      for(const k of ids){
        const status=doc.getElementById(menu(k).id+"-status");
        attr(status,"hidden",null);
        const extra=doc.createTextNode(" Loading models… ".repeat(8));
        status.appendChild(extra);
        undo.unshift(()=>extra.remove());
      }
      out.loading=boxes();
      const retry=ids.map(k=>doc.getElementById(menu(k).id+"-retry"));
      for(const e of retry)attr(e,"hidden",null);
      out.retry=boxes();
      out.buttons=retry.map(e=>e.getBoundingClientRect().width);
      for(const e of fields)attr(e.parentNode,"style","width:390px!important");
      out.narrow=boxes();
      out.wrap=ids.map(k=>doc.getElementById(menu(k).id+"-status").getBoundingClientRect().height);
    } finally {for(const restore of undo)restore()}
    out.restored=JSON.stringify(boxes())===JSON.stringify(out.initial);
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
