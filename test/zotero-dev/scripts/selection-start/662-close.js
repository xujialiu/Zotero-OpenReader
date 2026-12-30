(async () => {
  const s = Zotero.ZoteroTTSRun.state.inline, w = Zotero.getMainWindow();
  const wait = ms => Zotero.Promise.delay(ms);
  const ir = s.reader?._internalReader;
  let closed = !ir;
  if (ir) {
    ir._primaryView.clearSelection();
    ir.toggleReadAloudPopup(false);
    await wait(800);
    closed = !ir._readAloudManager.active && !ir._state.readAloudState.popupOpen &&
      !ir._primaryView.getSelectionPosition();
    if (!closed) throw Error('player/selection still open');
    s.reader.close();
    await wait(700);
  }
  if (s.item) await s.item.eraseTx();
  await wait(900);
  w.Zotero_Tabs.select(s.tab);
  w.minimize();
  for (const [k,[value,user]] of Object.entries(s.prefs)) {
    if (JSON.stringify(s.read(k))===JSON.stringify([value,user])) continue;
    if (user) Zotero.Prefs.set(k,value);
    else Services.prefs.clearUserPref('extensions.zotero.'+k);
  }
  await wait(500);
  const d = Zotero.ZoteroTTS.diagnostics;
  const logs = (await Zotero.Debug.get()).split('\n').filter(l=>/zotero-tts\]|zotero-tts\.js|dead object/i.test(l));
  const errors = Zotero.getErrors().map(String);
  for (const old of s.errors) if (errors.includes(old)) errors.splice(errors.indexOf(old),1);
  const out = {closed,readers:Zotero.Reader._readers.length,erased:!s.item || !Zotero.Items.get(s.item.id),
    rows:JSON.parse(await d.position()).database.rows,folder:JSON.parse(await d.positionSync()).folder,
    volume:JSON.parse(await d.engine()).volume,tab:w.Zotero_Tabs.selectedID,bounds:s.geometry(),settings:s.settings(),
    equal:Object.fromEntries(Object.entries(s.prefs).map(([k,v])=>[k,JSON.stringify(s.read(k))===JSON.stringify(v)])),
    errors:errors.map(e=>e.slice(0,115)),lines:logs.length,
    suspect:logs.filter(l=>/error|fail|dead object|zotero-tts\.js/i.test(l)).map(l=>l.slice(0,140))};
  if (!s.debug) Zotero.Debug.setStore(false);
  return JSON.stringify({...out,debug:Zotero.Debug.storing});
})()
