(async () => {
  try {
    const url="https://openrouter.ai/api/v1/audio/speech/models";
    const response=await Zotero.HTTP.request("GET",url,{anonymous:true,timeout:8000,successCodes:false});
    const code=response.channel.status;
    return JSON.stringify({status:response.status,code:code.toString(16),name:Object.keys(Cr).find(k=>Cr[k]===code)});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
