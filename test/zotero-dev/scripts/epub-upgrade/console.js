(async()=>{
 const events=[];
 for(const message of Services.console.getMessageArray()){
   try{
     const x=message.QueryInterface(Components.interfaces.nsIScriptError);
     if(/Permission denied to access property|dead object|zotero-tts\.js/.test(x.errorMessage+' '+x.sourceName))
       events.push([x.timeStamp,x.errorMessage,x.lineNumber,x.columnNumber,String(x.stack)]);
   }catch{}
 }
 return JSON.stringify({count:events.length,events});
})()
