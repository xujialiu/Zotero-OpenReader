(async () => {
  try {
    const out={};
    for(const k of ["enabled","apiKey","model","voices","includeOfficial","includeOwn","includeManual"]){
      const name="extensions.zotero.zotero-tts.openrouter."+k;
      const expected=k==="includeOfficial"?true:k==="enabled"||k.startsWith("include")?false:"";
      out[k]=[Services.prefs.prefHasUserValue(name),Zotero.Prefs.get(name,true)===expected];
    }
    return JSON.stringify(out);
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
