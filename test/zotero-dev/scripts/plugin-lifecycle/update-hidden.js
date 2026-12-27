(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
 const {check,wait,pause}=s,r=s.reader(),w=r._iframeWindow;
 check(s.safe(),'gate');
 s.press=async code=>{
   Zotero.getMainWindow().focus();w.focus();await pause(120);
   const tip=Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
   check(tip.beginInputTransactionForTests(w),'transaction');
   const event=(key,code,keyCode)=>new w.KeyboardEvent('',{key,code,keyCode});
   const shift=event('Shift','ShiftLeft',16),key=code==='Space'?event(' ','Space',32):event('P','KeyP',80);
   const seen=[],outer=[];s.keyTrace={code,events:outer};
   const record=e=>{if(e.code===code)seen.push([e.isTrusted,e.shiftKey,e.target.localName])};
   w.addEventListener('keydown',record,true);
   let result;
   try{
     tip.keydown(shift);
     try{result=tip.keydown(key)}finally{tip.keyup(key)}
   }finally{tip.keyup(shift);w.removeEventListener('keydown',record,true);s.keyTrace=null}
   await pause(520);
   return [result,outer.length?outer:seen];
 };
 s.stable=x=>x.same&&x.voice&&x.active&&x.ours&&x.changed&&x.ready&&x.otherClosed&&x.b[0]&&x.b[1]==='false'&&x.fallback===0;
 await wait(async()=>(await s.inspect()).ready);
 o.before=await s.inspect();
 const hidden=x=>s.stable(x)&&x.open===false&&x.paused&&x.a[0]&&x.a[1]==='false'&&x.starts===1;
 check(hidden(o.before),'hidden');
 o.key=await s.press('KeyP');o.after=await s.inspect();
 o.ok=hidden(o.after)&&o.key[1].length===1&&o.key[1][0][0]&&o.key[1][0][1]&&String(o.before.layout)===String(o.after.layout)&&o.before.a[2]===o.after.a[2];
 }catch(e){o.error=e.message;o.line=e.lineNumber}
 return JSON.stringify(o)
})()
