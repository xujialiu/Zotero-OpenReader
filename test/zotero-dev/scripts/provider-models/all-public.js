(async () => {
  try {
    const url="https://openrouter.ai/api/v1/audio/speech/models";
    const response=await Zotero.HTTP.request("GET",url,{anonymous:true,timeout:8000,successCodes:false});
    let count=null;
    try {count=JSON.parse(response.responseText).data?.length} catch {}
    return JSON.stringify({status:response.status,type:response.getResponseHeader("Content-Type"),count});
  } catch (e) { return JSON.stringify({error:String(e),line:e.lineNumber}); }
})()
