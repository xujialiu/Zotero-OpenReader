(async()=>{
 const s=Zotero.ZoteroTTSRun.state.tables,m=s.manager(),doc=s.settings().document,out=[]
 if(!m.active||!m.paused||!doc.createElementNS('http://www.w3.org/1999/xhtml','dialog').showModal)throw Error('guard prerequisites')
 for(const cancel of [true,false]){
 s.box().click()
 const notice=()=>doc.querySelector('#ztts-notice[open]')
 await s.wait(notice)
 const buttons=notice().querySelectorAll('button')
 out.push([Array.from(notice().querySelectorAll('div'),v=>v.textContent.slice(-150)),buttons[+cancel].textContent])
 buttons[+cancel].click()
 await s.wait(()=>!notice()&&m.active===cancel&&s.box().checked!==cancel)
 await Zotero.Promise.delay(200)
 out.push([m.active,m.paused,s.box().checked,s.read('zotero-tts.readAloud.skipEpubTables')])
 if(cancel&&(!m.paused||s.box().checked))break
 }
 return JSON.stringify(out)
})()
