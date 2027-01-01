(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const r = Z.Reader._readers.find(r=>r.itemID===s.items.terms);
  const i = r._internalReader, m = i._readAloudManager;
  if (m.active || !s.voice?.startsWith("system::") || w.Zotero_Tabs.selectedID!==r.tabID ||
      JSON.parse(await D.engine()).volume!==0 || JSON.parse(await D.positionSync()).folder) throw Error("Unsafe session");
  if (i._primaryView._readAloud.state.popupOpen) i.toggleReadAloudPopup(false);
  Z.Prefs.set("reader.readAloudVoices",JSON.stringify({en:{voice:s.voice,speed:1}}));
  Z.Prefs.set("zotero-tts.readAloud.memory",JSON.stringify({voice:{id:s.voice,lang:"en"}}));
  try {
    await i.toggleReadAloudPopup(true);
    for(let n=0;n<40 && !m._allVoices?.length;n++) await Z.Promise.delay(100);
    if (!m.selectedVoiceID) {
      await m.selectTier("system");
      await m.selectVoice(s.voice);
    }
    if(m.selectedVoiceID!==s.voice) throw Error("Unexpected voice");
    if (!m.active) {
      await Z.Promise.delay(800);
      const frame = r._iframeWindow.document.querySelector("iframe[src*=player]");
      frame.contentDocument.querySelector("button[title=Play]").click();
    }
  } finally {
    if (!m.paused) m.pause();
  }
  for(let n=0;n<50 && !i._readAloudSegments;n++){ await Z.Promise.delay(100); if(!m.paused) m.pause(); }
  if (!m.paused) m.pause();
  const list = i._readAloudSegments.segments, texts = [];
  for (let n=0;n<list.length;n++) texts.push(list[n].text);
  return JSON.stringify({active:m.active,paused:m.paused,id:m.selectedVoiceID,texts,play:typeof m.play});
})()
