(async()=>{
  const {state,params}=Zotero.ZoteroTTSRun,s=state.positionsCase,o={calls:[],events:[]},w=Zotero.getMainWindow();
  const {check,reader,live}=s;
  try{
    const mode=params.point,g=s.gap;
    check(s.issue===431 && ['captured','legacy'].includes(mode) && !live().active && s.safe(),'resume gate');
    o.mode=mode;o.stored=await s.stored();o.selection=s.selection();
    check(JSON.stringify(o.stored)===JSON.stringify(g[mode]) && !o.selection.some(Boolean),'unexpected stored position or selection');
    const ir=Cu.waiveXrays(reader()._internalReader);
    s.observe(o.events);
    s.wrap(ir,'_findReadAloudStartIndex',(fn,self,args)=>{
      const result=Reflect.apply(fn,self,args);
      // Observe only after forwarding the original objects. The plugin marks a stored point by identity.
      try {o.calls.push({result,target:JSON.parse(JSON.stringify(Cu.waiveXrays(args[1])))});}
      catch {o.calls.push({result,unreadable:true});}
      return result;
    });
    o.consumed=await s.press();
    o.first=await s.first();
    o.running=await s.wait(async()=>{
      const t=await s.sample();
      return t.state==='running' && t.playing && t.time>o.first.time && t;
    },650,15);
    s.freeze();
    o.text=live()._activeSegment?.text;o.paused=live().paused;
    o.ok=o.running.index===g.n && o.consumed===1 && o.calls[0]?.result===g.n && JSON.stringify(o.calls[0].target)===JSON.stringify(o.stored) &&
      o.first.index===g.n && o.first.active===g.n && o.first.playing && o.events[0]?.index===g.n &&
      o.events[0]?.text===g.text && o.text===g.text && o.paused;
    if(o.ok)s.resumed=mode;
  }catch(e){o.error=String(e.message).replace(/\/[^ ]+/g,'<path>');}
  finally {s.freeze();s.undo();if(w.windowState!==2)w.minimize();}
  return JSON.stringify(o);
})()
