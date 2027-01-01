(async()=>{
 const {state:s,params:p}=Zotero.ZoteroTTSRun,b=s.items[p.book],{i,m,r}=b,Z=Zotero;
 s.guard=async b=>{
   s.check(!(await s.diag('positionSync')).folder&&(await s.diag('engine')).volume===0&&Z.getMainWindow().Zotero_Tabs.selectedID===b.r.tabID,'Isolation');
   s.check(['zotero-standard.enabled','zotero-premium.enabled'].every(k=>Z.Prefs.get('zotero-tts.'+k)===false)&&JSON.parse(Z.Prefs.get('zotero-tts.readAloud.memory')).voice.id===s.voice,'Voice guard');
 };
 s.button=b=>b.r._iframeWindow.document.querySelector('iframe[src*=player]')?.contentDocument.querySelector('button[title=Play]');
 await s.guard(b);
 try{
   await i.toggleReadAloudPopup(true);
   await s.until(()=>m._allVoices?.length);
   if(!m.selectedVoiceID){await m.selectTier('system');await m.selectVoice(s.voice)}
   s.check(m.selectedVoiceID===s.voice,'Wrong voice');
 }finally{if(!m.paused)m.pause()}
 await s.until(()=>s.button(b),2500);
 return JSON.stringify({active:m.active,paused:m.paused,button:!!s.button(b),starts:b.starts.length,voice:m.selectedVoiceID===s.voice});
})()
