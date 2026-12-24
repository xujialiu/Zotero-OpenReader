(async()=>{
const {state:s,params:p}=Zotero.ZoteroTTSRun, w=Zotero.getMainWindow(), d=Zotero.ZoteroTTS.diagnostics, wait=ms=>Zotero.Promise.delay(ms);
const r=s.r,i=r._internalReader,m=i._readAloudManager,v=i._primaryView
const before=i._state.readAloudState.savedPosition
const target=s[p.source][p.target]
if(!s.listed)throw Error('voice')
if(p.entry==='selection'){
 v._setSelectionRanges(Cu.cloneInto([{pageIndex:0,position:target.sourcePosition,text:target.text,collapsed:false,anchor:true,head:true}],r._iframeWindow))
 if(!i.getSelectionPosition())throw Error('no selection')
}
const selection=i.getSelectionPosition()
r._iframeWindow.document.notifyUserGestureActivation()
if(p.entry==='jump')i.startReadAloudAtPosition(Cu.cloneInto(target.sourcePosition,r._iframeWindow))
else i.startReadAloudAtPosition()
for(let n=0;n<60&&(!m.active||!m.segments?.length||m.paused);n++)await wait(60)
await wait(160)
if(!m.paused)m.togglePaused()
await wait(160)
const row=JSON.parse(await d.engine()).readers.find(x=>x.itemID===r.itemID)
return JSON.stringify({before,selection,voice:m.selectedVoiceID,at:row.session.position,text:m.segments[row.session.position]?.text,highlight:v._readAloudHighlightedPosition,sentence:v._readAloudSentenceHighlightedPosition,player:JSON.parse(await d.pluginPlayer()).readers.map(x=>x.open),count:m.segments.length})
})()
