(async()=>{
 const {state:s}=Zotero.ZoteroTTSRun,Z=Zotero,w=Z.getMainWindow();
 s.diag=async name=>JSON.parse(await Z.ZoteroTTS.diagnostics[name]());
 s.read=k=>[Z.Prefs.get(k),Services.prefs.prefHasUserValue('extensions.zotero.'+k)];
 s.bounds=()=>[w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState,w.Zotero_Tabs.selectedID];
 s.check=(ok,msg)=>{if(!ok)throw Error(msg)};
 s.wait=ms=>Z.Promise.delay(ms);
 s.until=async(f,ms=6000)=>{let end=Date.now()+ms;while(!f()&&Date.now()<end)await s.wait(40);return !!f()};
 s.check(!s.prefs,'Existing baseline');
 const keys=['reader.readAloudVoices',...['webdav.enabled','readAloud.volume','system.enabled','zotero-standard.enabled','zotero-premium.enabled','highlight.sentence','highlight.word','readAloud.autoScrollMode','readAloud.replacements',...['FootnoteMarkers','Footnotes','CitationMarkers','Tables','Figures'].map(x=>'readAloud.skipEpub'+x),'readAloud.speedPercent','readAloud.memory'].map(x=>'zotero-tts.'+x)];
 s.prefs=Object.fromEntries(keys.map(k=>[k,s.read(k)]));
 s.original=s.bounds();s.debug=Z.Debug.storing;s.items={};s.undo=[];s.errors=Z.getErrors().map(String);
 const startup=await s.diag('startup'),sync=await s.diag('positionSync');
 s.check(!sync.folder&&!sync.transport.running&&!sync.shared.transport.running,'Isolation');
 w.minimize();Z.Debug.setStore(true);
 const sam=(await s.diag('systemProvider')).voices.find(x=>x.name.startsWith('Samantha')&&x.lang==='en-US');
 s.voice='system::'+sam.id;
 const pos=await s.diag('position');
 return JSON.stringify({version:Z.version,steps:startup.steps.length,failed:startup.failed,first:startup.steps[0],folder:sync.folder,sync:Z.Prefs.get('sync.autoSync'),rows:pos.database.rows,documents:sync.shared.documents.documents,tombstones:sync.tombstones,readers:Z.Reader._readers.length,settings:!!Services.wm.getMostRecentWindow('zotero:pref'),values:keys.slice(1,-1).map(k=>s.prefs[k][0]),voice:s.voice,bounds:s.original});
})()
