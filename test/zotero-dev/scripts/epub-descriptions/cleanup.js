(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const ids = Object.values(s.items);
  for (const r of [...Z.Reader._readers]) {
    if (!ids.includes(r.itemID)) continue;
    r._internalReader?.toggleReadAloudPopup(false);
    r.close();
  }
  await Z.Promise.delay(650);
  for (const id of ids) {
    const item = Z.Items.get(id);
    if (item) await item.eraseTx();
  }
  await Z.Promise.delay(900);
  w.Zotero_Tabs.select(s.tab);
  for (const [key,[value,user]] of Object.entries(s.prefs)) {
    if (JSON.stringify(s.read(key))===JSON.stringify([value,user])) continue;
    if (user) Z.Prefs.set(key,value,true);
    else Services.prefs.clearUserPref(key);
  }
  w.minimize();
  await Z.Promise.delay(900);
  const sync = JSON.parse(await D.positionSync());
  const debug = (await Z.Debug.get()).split("\n").filter(l=>/zotero-tts|dead object/i.test(l));
  s.log = debug;
  Z.Debug.setStore(s.debug);
  return JSON.stringify({gone:ids.every(id=>!Z.Items.get(id)), readers:Z.Reader._readers.length,
    settings:s.settings(),tab:s.tab===w.Zotero_Tabs.selectedID,
    bounds:[w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState],
    matches:Object.fromEntries(Object.entries(s.prefs).map(([k,v])=>[k,JSON.stringify(v)===JSON.stringify(s.read(k))])),
    folder:sync.folder,running:[sync.transport.running,sync.shared.transport.running],docs:sync.shared.documents,
    rows:JSON.parse(await D.position()).database.rows,debugRestored:Z.Debug.storing===s.debug,
    logLines:debug.length,issues:debug.filter(l=>/error|fail|dead object/i.test(l)).slice(-5),
    errors:Z.getErrors().map(e=>e.timeStamp+" "+e.message).filter(e=>!s.errors.includes(e))});
})()
