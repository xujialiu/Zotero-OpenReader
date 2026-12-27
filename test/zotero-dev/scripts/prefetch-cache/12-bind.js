(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,o={};
 try{
   s.finishWatch?.();
   if(!s.drop)s.bind();
   o.observer=s.observed;
   const win=Services.appShell.hiddenDOMWindow;
   o.hidden=!!win?.Promise&&!win.closed;
   o.changed=Object.keys(s.before).filter(n=>JSON.stringify(s.before[n])!==JSON.stringify(s.read(n)));
   o.off=s.read('webdav.enabled');
   o.ok=s.bound()&&s.gates()&&await s.quiet()&&o.observer&&o.hidden&&!o.changed.length&&!s.bad&&!s.httpBlocked;
 }catch(e){o.error=e.name}
 return JSON.stringify(o);
})()
