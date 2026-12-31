(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,m=s.live(),a=s.upgrade,v=Cu.waiveXrays(s.reader()._internalReader)._primaryView;
 const e=await s.engine(),o={guard:s.safe(),bound:s.bound(),http:s.http(),trace:s.trace,posts:s.posts.length-a.posts,active:m.active,paused:m.paused,idx:e?.session?.currentIndex,pos:e?.session?.position,voice:m.selectedVoiceID};
 try{
 const segment=m._activeSegment;
 o.text=segment?.text;o.source=JSON.stringify(segment?.sourcePosition)===a.source;
 o.paragraph=!!segment?.paragraphSourcePosition;
 o.range=v.toDisplayedRange(v._readAloud._positionToSelector(segment.sourcePosition))?.toString().trim();
 o.managerIndex=m.segments.indexOf(segment);
 o.ok=o.guard&&o.http&&!o.posts&&o.paused&&o.active&&o.managerIndex===a.index&&o.source&&o.paragraph&&o.text===a.text&&o.range===o.text;
 }catch(e){o.error=String(e);o.stack=String(e.stack).slice(0,220)}
 return JSON.stringify(o)
})()
