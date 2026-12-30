(async () => {
  const {state:{inline:s},params} = Zotero.ZoteroTTSRun;
  const w = Zotero.getMainWindow(), d = Zotero.ZoteroTTS.diagnostics;
  const sync = JSON.parse(await d.positionSync());
  if (sync.folder || sync.enabled || JSON.parse(await d.engine()).volume !== 0 ||
      Zotero.Reader._readers.length || s.item || s.rows ||
      Object.keys(s.prefs).some(k => JSON.stringify(s.read(k)) !== JSON.stringify(s.prefs[k])))
    throw Error('Check disposable baseline');
  const voices = JSON.parse(await d.systemProvider()).voices;
  const local = voices.find(v=>v.name==='Samantha') || voices.find(v=>v.lang==='en-US');
  s.voice = 'system::' + local.id;
  Zotero.Prefs.set('zotero-tts.readAloud.defaultVoice',JSON.stringify({id:s.voice,lang:'en'}));
  Zotero.Prefs.set('zotero-tts.readAloud.memory',JSON.stringify({voice:{id:s.voice,lang:'en'}}));
  s.item = await Zotero.Attachments.importFromFile({file:params.root+'/.tmp/selection.epub',
    libraryID:Zotero.Libraries.userLibraryID,title:'Selection start fixture 662'});
  try {
    w.restore();
    const ready = async () => {
      s.reader = await Zotero.Reader.open(s.item.id);
      while (!s.reader._internalReader?._readAloudManager) await Zotero.Promise.delay(100);
      const ir = s.reader._internalReader;
      await ir._loadSDT();
      const doc = ir._primaryView._iframeDocument;
      while (!doc.querySelector('p:has(a)')?.getBoundingClientRect().width) await Zotero.Promise.delay(100);
      return JSON.stringify({id:s.item.id,voice:s.voice,mapper:!!ir._sdt.mapper,
        long:doc.querySelector('p:has(code)')?.textContent,diag:JSON.parse(await d.selectionStart())});
    };
    return await Promise.race([ready(),Zotero.Promise.delay(23500).then(()=>{throw Error('reader timeout')})]);
  } finally { w.minimize(); }
})()
