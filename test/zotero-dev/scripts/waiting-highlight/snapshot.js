(async()=>{
 const z=Zotero,{params:{fixturesDir},state:{wait408:{r,i,v}}}=z.ZoteroTTSRun
 const item=z.Items.get(r.itemID),doc=v._iframeWindow.document,first=doc.querySelector("p")
 return JSON.stringify({stored:item.isStoredFileAttachment(),mode:item.attachmentLinkMode,mime:item.attachmentContentType,reader:r.type,internal:i._type,view:v.constructor.name,
 same:await IOUtils.readUTF8(await item.getFilePathAsync())===await IOUtils.readUTF8(fixturesDir+"/return-key/return-key.html"),paragraphs:doc.querySelectorAll("p").length,first:first?.textContent.slice(0,25),width:first?.getBoundingClientRect().width,ready:doc.readyState})
})()
