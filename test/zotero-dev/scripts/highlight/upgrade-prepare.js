(async () => {
  const s = Zotero.ZoteroTTSRun.state.highlightCase,
    i = Cu.waiveXrays(s.reader()._internalReader),
    m = i._readAloudManager;
  s.check(s.safe() && s.same() && m.paused, 'upgrade');
  i.toggleReadAloudPopup(false);
  await s.pause(450);
  await s.suspend();
  s.check(!m.active && s.same(), 'close');
  s.unbind();
  return JSON.stringify({
    same: s.same(),
    active: m.active,
    guardsRestored: s.restored.length,
    volume: s.get('readAloud.volume'),
    folder: s.get('webdav.enabled'),
  });
})();
