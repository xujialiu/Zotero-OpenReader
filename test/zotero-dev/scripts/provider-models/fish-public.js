(async () => {
  try {
    const w=Services.wm.getMostRecentWindow("zotero:pref");
    await w.Zotero_Preferences.navigateToPane("zotero-tts-pane");
    const s=Zotero.ZoteroTTSRun.state.models;
    const url="https://api.fish.audio/model?author_id=d8b0991f96b44e489422ca2ddf0bd31d&page_size=100&page_number=";
    const start=Date.now();
    let first;
    for(let page=1;page<=7 && Date.now()-start<12000;page++){
      const res=await Zotero.HTTP.request("GET",url+page,{timeout:5000,responseType:"json",anonymous:true});
      const {items,total}=res.response;
      const item=items.find(x=>x.title==="Sarah");
      first??=items[0];
      if(item || page*100>=total || Date.now()-start>=12000){
        const x=item||first;
        if(!/^[a-f0-9]{32}$/.test(x._id))throw Error("Invalid public ID");
        s.speaker={name:x.title,id:x._id};
        return JSON.stringify({page,total,...s.speaker});
      }
    }
    throw Error("No public speaker");
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
