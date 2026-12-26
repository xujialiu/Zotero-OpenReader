(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, r = Zotero.Reader._readers[0];
  const i = r._internalReader, m = i._readAloudManager;
  if (Zotero.Items.get(r.itemID).key !== params.key || m.active || !m.paused ||
      (m.selectedVoiceID && !m.selectedVoiceID.startsWith('system::')) || s.settings() || s.read('openrouter.apiKey')[0] ||
      s.read('readAloud.volume')[0] !== 0 || (await s.diagnostics('positionSync')).folder) throw Error('Unsafe baseline');
  const set = (k,v) => Zotero.Prefs.set(s.full(k),v,true);
  const { voice } = JSON.parse(s.prefs[s.doc][0]);
  if (!voice.id.startsWith('system::')) throw Error('Expected listed System choice');
  set('readAloud.memory', JSON.stringify({voice}));
  set('openrouter.apiKey','dummy-public-catalog-only');
  set('openrouter.enabled',true);
  // Show the native popup flag without invoking the automatic start command.
  const internal = Components.utils.waiveXrays(i);
  internal._updateState(Components.utils.cloneInto({readAloudState:{
    ...internal._state.readAloudState,popupOpen:true}},r._iframeWindow));
  s.player = async () => (await s.diagnostics('pluginPlayer')).readers[0];
  s.frame = () => r._iframeWindow.document.querySelector('#ztts-player-frame').contentDocument;
  for (let n=0; n<50; n++) {
    await Zotero.Promise.delay(100);
    const p = await s.player();
    if (p.open && p.state.providers.some(v=>v.value==='openrouter')) break;
  }
  const p = await s.player();
  return JSON.stringify({open:p.open,ready:p.ready,expanded:p.expanded,providers:p.state.providers,
    active:m.active,paused:m.paused,id:m.selectedVoiceID,buttons:s.frame().querySelectorAll('[data-pick]').length});
})()
