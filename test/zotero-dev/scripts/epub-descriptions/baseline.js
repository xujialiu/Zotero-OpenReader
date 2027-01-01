(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  if (s.prefs) throw Error("Keep existing snapshot");
  s.tab ??= w.Zotero_Tabs.selectedID;
  s.bounds ??= [w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.windowState];
  w.minimize();
  const prefix = "extensions.zotero.zotero-tts.";
  s.read = k => [Z.Prefs.get(k,true), Services.prefs.prefHasUserValue(k)];
  s.prefs = Object.fromEntries(["extensions.zotero.reader.readAloudVoices",
    ...["webdav.enabled","system.enabled","zotero-standard.enabled","zotero-premium.enabled",
    "readAloud.volume","readAloud.speedPercent","readAloud.memory"].map(k=>prefix+k)].map(k=>[k,s.read(k)]));
  s.errors = Z.getErrors().map(e=>e.timeStamp+" "+e.message);
  s.debug = Z.Debug.storing;
  Z.Debug.setStore(true);
  s.items = {};
  s.settings = () => !!Services.wm.getMostRecentWindow("zotero:pref");
  const sync = JSON.parse(await D.positionSync());
  const voice = JSON.parse(await D.systemProvider()).voices.find(v=>v.name.startsWith("Samantha") && v.lang==="en-US");
  const rows = JSON.parse(await D.position()).database.rows;
  const off = ["app.update.auto","extensions.zotero.httpServer.enabled","extensions.zotero.sync.autoSync","extensions.update.enabled"].map(k=>s.read(k)[0]);
  const values = Object.values(s.prefs).slice(1,6).map(v=>v[0]);
  const ok = !sync.folder && !sync.transport.running && !sync.shared.transport.running &&
    !Z.Reader._readers.length && !s.settings() && !rows && voice && off.every(x=>x===false) &&
    JSON.stringify(values)==="[false,true,false,false,0]";
  if (ok) s.voice = "system::"+voice.id;
  return JSON.stringify({ok,values,off,rows,voice,settings:s.settings(),readers:Z.Reader._readers.length,
    folder:sync.folder,window:w.windowState,memoryLength:s.prefs[prefix+"readAloud.memory"][0]?.length});
})()
