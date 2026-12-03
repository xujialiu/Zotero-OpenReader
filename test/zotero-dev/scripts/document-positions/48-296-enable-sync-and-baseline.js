// #296 setup: snapshot the empty disposable position store and enable only
// position sync against the already-confirmed loopback folder.
(async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const S = Zotero.ZoteroTTSRun.state;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const pos = () => JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const store = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const files = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsFiles());
  if (!S.isolate?.baseline || !S.loopbackFixture) throw new Error('isolated baseline or loopback fixture missing');
  if (files.error || !Array.isArray(files.files)) throw new Error('loopback WebDAV listing failed');
  if (files.files.length) throw new Error('loopback WebDAV was not empty before #296');
  S.positions296Baseline = { store, files: files.files };
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', false);
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  p.setBoolPref(prefix + 'webdav.syncPositions', true);
  const deadline = Date.now() + 20000;
  let current;
  while (Date.now() < deadline) {
    current = pos();
    if (current.transport?.running === false && current.shared?.transport?.running === false
      && current.transport?.lastOutcome !== null && current.shared?.transport?.lastOutcome !== null) break;
    await sleep(250);
  }
  current ??= pos();
  if (current.folder !== true || current.enabled !== true || current.transport?.running !== false || current.shared?.transport?.running !== false) {
    throw new Error('position sync did not settle on the isolated folder');
  }
  if (!['ok', 'skipped'].includes(current.transport.lastOutcome) || !['ok', 'skipped'].includes(current.shared.transport.lastOutcome)) {
    throw new Error('position sync preflight returned an error');
  }
  S.positionSync296Start = current;
  return JSON.stringify({
    step: '296-baseline',
    nativeRowsBefore: store.database?.rows ?? null,
    sharedDocumentsBefore: current.shared?.documents?.documents ?? null,
    sharedItemsBefore: current.shared?.documents?.items ?? null,
    folder: current.folder,
    positionSyncEnabled: current.enabled,
    settingsSyncEnabled: p.getBoolPref(prefix + 'webdav.syncSettings'),
    autoUploadEnabled: p.getBoolPref(prefix + 'webdav.autoUploadSettings'),
    nativeOutcome: current.transport.lastOutcome,
    sharedOutcome: current.shared.transport.lastOutcome,
    serverFilesBefore: files.files.length,
  });
})();
