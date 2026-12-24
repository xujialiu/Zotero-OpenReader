(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const v=s.r._internalReader._primaryView,doc=v._iframeWindow.document
const node=Array.from(doc.querySelectorAll('text')).find(n=>n.textContent==='Panel X').parentNode.parentNode.nextSibling
const a=v.toDisplayedRange(v._readAloud.state.activeWordSourcePosition)
const box=x=>{const b=x.getBoundingClientRect();return [b.left,b.top,b.right,b.bottom]}
const path=v._annotationShadowRoot.querySelector('g[fill] path')
return JSON.stringify([node.data,a.toString(),a.startContainer===node,a.startOffset,a.endContainer===node,a.endOffset,box(a),box(path),path.parentNode.getAttribute('fill')])
})()
