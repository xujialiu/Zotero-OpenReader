// #306 case baseline, item 0: snapshot every named pref this case may touch,
// including user-value flags and dynamic document-voice branch keys, settle the
// plugin's transports, confirm the WebDAV folder switch is off, mute, enable the
// debug store and confirm the minimized host. Secret-bearing values stay in run
// state and are reported only by presence or length.
(async () => {
  const d = Zotero.ZoteroTTS.diagnostics;
  const startup = JSON.parse(d.startup());
  if (startup.version !== '1.17.7' || !startup.steps.every(x=>x.ok) || startup.failed.length) throw Error('startup');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const p = Services.prefs;
  const P = 'extensions.zotero.zotero-tts.';
  const state = Zotero.ZoteroTTSRun.state;
  const params = Zotero.ZoteroTTSRun.params || {};
  const named = [
    'compatibleMigration', 'webdav.syncState', 'openai.server', 'lastPane',
    'openai-official.enabled', 'openai-official.apiKey', 'openai-official.model', 'openai-official.voices',
    'compatible.enabled', 'compatible.officialKey', 'compatible.baseURL', 'compatible.apiKey',
    'compatible.model', 'compatible.voices', 'compatible.headers',
    'readAloud.defaultVoice', 'readAloud.favoriteVoices', 'readAloud.memory', 'readAloud.volume',
    'documentVoices.user/TEST0306',
    'mimo.enabled', 'mimo.apiKey', 'mimo.model', 'mimo.voices',
    'system.enabled', 'zotero-standard.enabled', 'zotero-premium.enabled',
    'webdav.enabled', 'webdav.autoUploadSettings', 'webdav.syncPositions', 'webdav.syncSettings',
  ];
  const fullKey = name => name === 'lastPane' ? 'extensions.zotero.lastSelectedPrefPane' : P + name;
  const readEntry = name => {
    const key = fullKey(name);
    const type = p.getPrefType(key);
    const user = p.prefHasUserValue(key);
    let value = null;
    if (type === p.PREF_STRING) value = p.getStringPref(key);
    else if (type === p.PREF_BOOL) value = p.getBoolPref(key);
    else if (type === p.PREF_INT) value = p.getIntPref(key);
    return { type, user, value };
  };
  const raw = {};
  for (const name of named) raw[name] = readEntry(name);
  if (state.raw || raw['webdav.enabled'].value !== false || raw['readAloud.volume'].value !== 0 ||
      Zotero.Reader._readers.length || Services.wm.getMostRecentWindow('zotero:pref')) throw Error('unsafe baseline');
  const w = Zotero.getMainWindow();
  const bounds = () => [w.screenX,w.screenY,w.outerWidth,w.outerHeight,w.Zotero_Tabs.selectedID];
  const errors = () => Array.from(Zotero.getErrors(), x=>String(x.message || x));
  const idle = async () => {
    const t = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync()).transport;
    const u = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload()).autoUpload;
    return t.running === false && t.pendingChange === false && u.pending === false;
  };
  for(let i=0;i<20 && !await idle();i++) await sleep(200);
  const folder = JSON.parse(await d.positionSync()).folder;
  if (folder !== false || !await idle() || w.windowState !== 2) throw Error('isolation');
  const rows = JSON.parse(await d.position()).database.rows;
  const snapshot = () => JSON.stringify(named.map(readEntry));
  Object.assign(state,{raw,readEntry,fullKey,bounds,before:bounds(),rows,idle,errors,ring:errors(),snapshot,
    debug:!!Zotero.Debug.storing,requests:0,visible:0});
  if (!state.debug) Zotero.Debug.setStore(true);
  state.log = String(await Zotero.Debug.get());
  state.http = {observe(c){
    if (['api.openai.com','example.invalid'].includes(c.QueryInterface(Ci.nsIHttpChannel).URI.host)) state.requests++;
  }};
  Services.obs.addObserver(state.http,'http-on-modify-request');
  state.toast = new w.MutationObserver(()=>{
    if(w.document.getElementById('ztts-compatible-notice')?.style.opacity === '1') state.visible++;
  });
  state.toast.observe(w.document.documentElement,{attributes:true,attributeFilter:['style'],subtree:true,childList:true});
  return JSON.stringify({version:startup.version,steps:startup.steps.length,failed:startup.failed,zotero:Zotero.version,
    rows,folder,volume:0,minimized:true,readers:0,pane:false,idle:true,errors:state.ring.length});
})()
