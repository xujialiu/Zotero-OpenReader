(async()=>{
  const s=Zotero.ZoteroTTSRun.state.positionsCase,o={},[a,b]=s.fixtures;
  const {check,wait,get,pause}=s,n='fish.apiKey';
  try{
    o.stage='guard';
    check(s.safe() && (await s.player()).flat().every(Boolean) && !get('fish.enabled'),'pair');
    const initial=get(n),writes=s.writes=[];
    s.token=Zotero.Prefs.registerObserver('zotero-tts.'+n,()=>writes.push(s.player()));
    const prefs=()=>Services.wm.getMostRecentWindow('zotero:pref');
    o.stage='pane';
    Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
    const win=s.win=await wait(prefs);
    await wait(()=>win.document.readyState==="complete" && win.Zotero_Preferences?.navigation);
    await win.Zotero_Preferences.navigateToPane('zotero-tts-pane');
    const d=win.document,by=id=>d.getElementById('ztts-'+id);
    const box=await wait(()=>by('fish-api-key'));
    const masked=s.masked=()=>win.getComputedStyle(box).getPropertyValue('-webkit-text-security')==='disc';
    await wait(()=>box.value===initial && masked());
    o.masked=masked();o.editable=!box.disabled&&!box.readOnly;
    check(o.editable && s.safe(),'editable');
    const clear=s.clear=()=>{
      box.focus();box.value='';box.dispatchEvent(new win.Event('input',{bubbles:true}));
    };
    const ask=s.ask=async()=>{
      clear();
      const dialog=await wait(()=>by('notice'));
      const labels=Array.from(dialog.querySelectorAll('button'),b=>b.textContent.trim());
      const text=Array.from(dialog.querySelectorAll('div'),x=>x.textContent).join(' ');
      check(labels.join('|')==='Close and continue|Cancel' && text.includes(a.title) && !text.includes(b.title),'question');
      return dialog;
    };
    o.stage='impact';
    const impact=JSON.parse(await Zotero.ZoteroTTS.diagnostics.readingImpact({[n]:''})).affected;
    o.onlyA=impact.length===1 && impact[0]===a.title;
    check(o.onlyA,'impact');
    o.stage='cancel';
    const dialog=await ask();
    o.dialogOnlyA=true;o.before=writes.length;
    dialog.querySelectorAll('button')[1].click();
    await wait(()=>!by('notice'));await pause(250);
    o.after=writes.length;
    box.focus();box.blur();await pause(400);
    o.blur=writes.length;o.same=box.value===initial && get(n)===initial;
    o.players=await s.player();
    check(!o.blur && o.same && o.players.flat().every(Boolean),'cancel');
    o.stage='fresh';
    const target=x=>x.i===0 && x.text.includes('final paragraph of fixture A');
    o.prior=s.calls.filter(target).length;
    check(!o.prior && s.safe(),'uncached');
    a.r._iframeWindow.document.notifyUserGestureActivation();
    a.m.repositionTo(15);
    await pause(120);
    if(a.m.paused)a.m.togglePaused();
    await wait(async()=>{
      const e=await a.engine();
      o.index=e.session?.currentIndex;o.time=e.session?.playbackTime;
      return o.index===15 && o.time>0;
    });
    if(!a.m.paused)a.m.togglePaused();
    await pause(200);
    o.target=s.calls.filter(target).length;
    o.ok=o.target===1 && s.safe() && !writes.length && (await s.player()).flat().every(Boolean);
  }catch(e){o.failure=e.name;o.line=e.lineNumber;if(a.m.active&&!a.m.paused)a.m.togglePaused();}
  o.hits=s.hits;o.bad=s.bad;o.http=s.httpBlocked||0;
  return JSON.stringify(o);
})()
