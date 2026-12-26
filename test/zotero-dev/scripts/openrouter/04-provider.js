(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const s = state.or411, w = Zotero.getMainWindow();
  const wait = s.wait = async fn => {
    for (let n=0; n<50; n++) {
      if (await fn()) return true;
      await Zotero.Promise.delay(100);
    }
    return false;
  };
  if (!(await s.player()).open) w.restore();
  if (!(await s.player()).open) {
    const r = Zotero.Reader._readers[0], i = Components.utils.waiveXrays(r._internalReader);
    i.toggleReadAloudPopup(false);
    await Zotero.Promise.delay(1100);
    i._updateState(Components.utils.cloneInto({readAloudState:{
      ...i._state.readAloudState,popupOpen:true}},r._iframeWindow));
  }
  const d = s.frame();
  if (!await wait(async () => (await s.player()).open)) return JSON.stringify({open:false,window:w.windowState});
  const pick = s.pick = key => {
    const button = d.querySelector('[data-pick="'+key+'"]');
    if (button.getAttribute('aria-expanded') !== 'true') button.click();
  };
  s.before = s.read(s.doc)[0];
  pick('provider');
  d.querySelector('.option[data-value="openrouter"]').click();
  await wait(async () => (await s.player()).state.provider === 'openrouter');
  const p = await s.player(), a = p.state;
  return JSON.stringify({open:p.open,expanded:p.expanded,provider:a.provider,locale:a.locale,
    locales:a.locales.slice(0,6),voices:a.voices.length,draft:a.chooseVoice,active:a.active,
    playing:a.playing,unchanged:s.before===s.read(s.doc)[0],window:w.windowState});
})()
