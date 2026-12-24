(async()=>{
 const {state:{wait408:a},params:{port}}=Zotero.ZoteroTTSRun
 if((await a.sync()).some(Boolean)||!Number.isInteger(port)) throw Error("Isolation")
 for(let k of a.providers) a.set(k,false)
 for(let [k,v] of Object.entries({"local.baseURL":"http://127.0.0.1:"+port,"local.engine":"kokoro","local.headers":"","local.voice":"af_fake","local.enabled":true,"readAloud.volume":0,"readAloud.prefetchCustom":true,"readAloud.prefetchSentences":3,"readAloud.prefetchRequests":1,"readAloud.sentenceDelayMs":1000,"readAloud.paragraphDelayMs":1000,"readAloud.sentenceDelayEnabled":true,"readAloud.paragraphDelayEnabled":true,"highlight.word":true,"highlight.sentence":false,"highlight.sentenceColor":"#ff3366","highlight.sentenceAlpha":40,"highlight.wordColor":"#3478f6","highlight.wordAlpha":70,"readAloud.memory":JSON.stringify({voice:{id:"local::af_fake",lang:"en"}})})) a.set(k,v)
 a.sleep=ms=>Zotero.Promise.delay(ms)
 a.check=()=>[a.providers.filter(k=>a.read(k)[0]),a.read("readAloud.volume")[0],a.read("readAloud.memory")[0]]
 await a.sleep(500)
 return JSON.stringify(a.check())
})()
