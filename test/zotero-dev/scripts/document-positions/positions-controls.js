(async () => {
  const {state}=Zotero.ZoteroTTSRun, s=state.positionsCase,w=Zotero.getMainWindow(),o={};
  const {check,wait,pause,reader,live}=s;
  try {
    check(s.safe() && s.listed && !s.hooks.length,'controls gate');
    s.index=()=>{
      const m=live(),a=m._activeSegment;
      if (!a) return null;
      for (let i=0;i<m._segments.length;i++) if (m._segments[i]===a || m._segments[i].text===a.text) return i;
      return -1;
    };
    s.selection=()=>{
      const r=reader(),ir=r._internalReader, v=ir._primaryView;
      return [r._iframeWindow.getSelection()?.toString().length||0,
        v?._iframeWindow?.getSelection()?.toString().length||0,
        ir._state?.selectionPopup?1:0,ir._state?.selectedAnnotationIDs?.length||0];
    };
    s.guard=()=>{
      check(s.safe() && w.Zotero_Tabs.selectedID===state.fixture.tabID && s.listed,'unsafe playback');
      const m=live();
      if(m.active && m.selectedVoiceID && m.selectedVoiceID!==s.voice.id) {
        if(!m.paused) m.pause();
        throw Error('unexpected voice paused');
      }
    };
    s.press=async ()=>{
      w.restore(); w.focus(); await pause(360);
      s.guard();
      check(!live().active && !s.selection().some(Boolean),'idle without selection required');
      const tip=Components.classes['@mozilla.org/text-input-processor;1'].createInstance(Components.interfaces.nsITextInputProcessor);
      check(tip.beginInputTransactionForTests(w),'input transaction');
      const key=(key,code,keyCode,shiftKey=false)=>new w.KeyboardEvent('',{key,code,keyCode,shiftKey});
      tip.keydown(key('Shift','ShiftLeft',16));
      let consumed;
      try {
        consumed=tip.keydown(key(' ','Space',32,true));
        tip.keyup(key(' ','Space',32,true));
      } finally { tip.keyup(key('Shift','ShiftLeft',16)); }
      return consumed;
    };
    s.sample=async ()=>{
      s.guard();
      const e=await s.engine(), t=e?.session;
      return {state:e?.audio?.state,time:t?.playbackTime,index:t?.currentIndex,playing:t?.playing,
        speed:t?.speed,duration:t?.clipDuration,voice:t?.voice===s.voice.id,active:s.index(),error:t?.error};
    };
    s.first=()=>wait(async()=>{const t=await s.sample();return t.playing && t.voice && t.index>=0 && t;},6200,10);
    s.freeze=()=>{
      const m=live();
      if (m.active && !m.paused) reader()._internalReader.toggleReadAloudPaused(true);
    };
    s.wrap=(target,key,observe)=>{
      const own=Object.getOwnPropertyDescriptor(target,key), fn=target[key];
      check(typeof fn==='function','missing '+key);
      const wrapper=Cu.waiveXrays(Cu.exportFunction(function(...args){
        return observe(fn,this,args);
      },target));
      target[key]=wrapper;
      check(target[key]===wrapper,'wrap '+key);
      s.hooks.push(()=>{
        check(target[key]===wrapper,'lost '+key);
        if(own) Object.defineProperty(target,key,own); else delete target[key];
        check(target[key]===fn,'restore '+key);
        s.restored.push(key);
      });
    };
    s.undo=()=>{while(s.hooks.length) s.hooks.pop()();};
    s.observe=log=>{
      s.wrap(Cu.waiveXrays(live()._options),'onStateChange',(original,self,args)=>{
        try {
          const m=live();
          if(m.active && !m.paused && m._activeSegment) {
            const index=s.index();
            if(log.at(-1)?.index!==index) log.push({index,text:String(m._activeSegment.text),at:Date.now()});
          }
        } catch { log.push({error:'observation'}); }
        return Reflect.apply(original,self,args);
      });
    };
    o.noSelection=s.selection();o.safe=s.safe();o.ok=!o.noSelection.some(Boolean)&&o.safe;
  } catch(e) {o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  return JSON.stringify(o);
})()
