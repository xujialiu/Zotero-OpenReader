(async()=>{
 const {state:{wait408:a},params:{failureIndex,root}}=Zotero.ZoteroTTSRun,{i,m,sleep}=a
 const flag=root+"/.tmp/zotero-dev/408/fail",out={}
 try{
 await IOUtils.writeUTF8(flag,"500")
 i.startReadAloudAtPosition(i._readAloudSegments.segments[failureIndex].position)
 await sleep(850);out.wait=await a.capture()
 await a.until(async()=>!!(await a.engine()).session?.error)
 await sleep(220);out.failed=await a.capture()
 await IOUtils.remove(flag)
 m.retry()
 await sleep(500);out.retry=await a.capture()
 await a.until(async()=> (await a.engine()).session?.playing)
 await sleep(60);out.word=await a.capture()
 }catch(e){out.error=String(e)}
 finally{await IOUtils.remove(flag,{ignoreAbsent:true});i.toggleReadAloudPopup(false)}
 await sleep(3200);out.closed=await a.capture()
 return JSON.stringify(out)
})()
