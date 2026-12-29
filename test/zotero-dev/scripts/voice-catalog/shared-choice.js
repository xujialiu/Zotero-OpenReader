(async()=>{
 const s=Zotero.ZoteroTTSRun.state.positionsCase,{wait,check,pause}=s,o={};
 try{
 const item=await s.importPDF('A',s.kok);
 const A=s.A=await s.open(item,s.kok),B=s.B=await s.open(item,s.kok,true);
 o.same=A.r!==B.r&&A.r.itemID===B.r.itemID;o.key=item.key;check(o.same,'pair');
 const fail=async X=>{
 await X.select();X.toggle();
 await wait(async()=>{const src=(await X.list()).sources;return src?.local==='failed'&&src.compatible==='ready'&&!X.q('.status-button').hidden});
 await pause(450);X.q('.status-button').click();await wait(()=>X.q('.retry'));
 const result=[X.q('.status-button').title,X.q('.retry').dataset.operation,X.m.active];
 X.q('.status-button').click();return result
 };
 o.a=await fail(A);o.b=await fail(B);
 check(o.a[1]==='start'&&o.b[1]==='start'&&!A.m.active&&!B.m.active,'failed start');
 for(const [k,v] of [['provider','compatible'],['locale','mul'],['voice',s.voice.id]]){
 const sel='.option[data-value="'+v+'"]';
 if(!B.q(sel))B.q('[data-pick="'+k+'"]').click();
 const btn=await wait(()=>B.q(sel),1500);btn.click();await pause(450);
 }
 B.toggle();await wait(()=>B.frame.hidden);
 o.saved=await Promise.all([A.saved(),B.saved()]);check(o.saved.every(x=>x.manual&&x.voice.id===s.voice.id&&x.voice.lang==='mul'),'choice');
 await A.select();await pause(850);
 const status=A.q('.status-button');o.dom=[status.hidden,status.title];
 if(!status.hidden){status.click();await pause(150);o.op=A.q('.retry')?.dataset.operation;status.click()}
 o.before=s.posts.length;o.idle=!A.m.active&&!B.m.active;
 o.failed=(await A.list()).sources.local;o.err=(await A.player()).state.error;
 check(o.idle&&!o.before&&o.failed==='failed'&&o.dom[1]!==o.a[0]&&(!o.op||o.op==='catalog'),'stale');
 A.r._iframeWindow.document.notifyUserGestureActivation();A.q('.play').click();
 await wait(async()=>s.posts.length&&(await A.engine()).session?.playing);
 o.first=s.posts[0];o.voice=(await A.engine()).session.voice;o.other=B.m.active;
 o.ok=o.voice===s.voice.id&&o.first[2]==='lantern'&&!o.other;
 }catch(e){o.error=e.message;o.line=e.lineNumber}finally{Zotero.getMainWindow().minimize()}
 return JSON.stringify(o)
})()
