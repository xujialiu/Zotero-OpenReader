// Snapshot this case's touched state, erase and re-import the tracked PDF
// fixture, open its reader, and prepare the muted local System voice.
// Restores in `finally` are done by 13-cleanup.js; this script only reads.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const P = 'extensions.zotero.zotero-tts.';
  const ZP = 'extensions.zotero.';
  const out = {};
  const names = [
    'readAloud.skipPdfFootnoteMarkers', 'readAloud.skipPdfFootnotes',
    'readAloud.skipEpubFootnoteMarkers', 'readAloud.skipEpubFootnotes',
    'readAloud.volume', 'readAloud.memory', 'readAloud.defaultVoice',
    'readAloud.replacements', 'system.enabled', 'local.enabled',
    'cacheAudio', 'readAloud.prefetchCustom', 'readAloud.prefetchSentences',
    'readAloud.prefetchRequests', 'readAloud.globalSpeed',
    'readAloud.speedPercent', 'readAloud.sentenceDelayEnabled',
    'readAloud.sentenceDelayMs',
  ];
  const nativeNames = ['reader.readAloudVoices', 'sync.autoSync'];
  const readOne = (name, zPrefix) => {
    const full = (zPrefix ? ZP : P) + name;
    const b = Services.prefs.getBranch('');
    const t = b.getPrefType(full);
    const type = t === 32 ? 'string' : t === 64 ? 'number' : t === 128 ? 'boolean' : null;
    const value = type === 'string' ? b.getStringPref(full, null)
      : type === 'number' ? b.getIntPref(full, null)
      : type === 'boolean' ? b.getBoolPref(full, null) : null;
    return { type, value, userValue: b.prefHasUserValue(full) };
  };
  const snapshot = { prefs: {}, nativePrefs: {}, debugStoring: !!Zotero.Debug.storing,
    windowState: Zotero.getMainWindow().windowState };
  for (const n of names) snapshot.prefs[n] = readOne(n, false);
  for (const n of nativeNames) snapshot.nativePrefs[n] = readOne(n, true);
  S.baseline268 = snapshot;
  out.snapshotPrefs = names.length;
  out.snapshotNativePrefs = nativeNames.length;
  if (!snapshot.debugStoring) Zotero.Debug.setStore(true);
  out.debugStoringNow = !!Zotero.Debug.storing;
  Zotero.Prefs.set('zotero-tts.readAloud.volume', 0);
  out.volumeNow = Zotero.Prefs.get('zotero-tts.readAloud.volume');
  const positionSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
  S.positionRowsBefore268 = positionSync.database?.rows ?? [];
  out.positionRowsBefore = S.positionRowsBefore268.length;
  const fixturePath = PathUtils.join(Zotero.ZoteroTTSRun.params.fixturesDir, 'pdf-footnotes', 'pdf-footnotes.pdf');
  out.fixturePath = fixturePath;
  // Erase any earlier disposable import, then re-import the tracked bytes.
  const titles = ['ZTTS 268 PDF footnotes'];
  for (const title of titles) {
    const search = new Zotero.Search();
    search.addCondition('title', 'is', title);
    const ids = await search.search();
    for (const id of ids) {
      const item = Zotero.Items.get(id);
      if (item && !item.parentItemID) await item.eraseTx();
    }
  }
  const imported = await Zotero.Attachments.importFromFile({
    file: fixturePath,
    libraryID: Zotero.Libraries.userLibraryID,
    title: 'ZTTS 268 PDF footnotes',
  });
  const item = typeof imported === 'number' ? Zotero.Items.get(imported) : imported;
  const att = item.isAttachment() ? item : item.getAttachments().map((id) => Zotero.Items.get(id))[0];
  S.fixtureItemID = item.id;
  S.fixtureKey = item.key;
  S.fixtureAttachmentID = att.id;
  out.itemID = item.id;
  out.itemKey = item.key;
  out.attachmentID = att.id;
  out.title = item.getField('title');
  const opened = await Zotero.Reader.open(item.id);
  out.openedType = typeof opened;
  const deadline = Date.now() + 24000;
  let reader = null;
  while (!reader && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 700));
    reader = (Zotero.Reader._readers || []).find((r) => r.itemID === item.id);
    if (reader && !(reader._internalReader && reader._internalReader._readAloudManager)) reader = null;
  }
  out.reader = {
    found: !!reader,
    itemID: reader?.itemID ?? null,
    internal: !!reader?._internalReader,
    manager: !!reader?._internalReader?._readAloudManager,
    active: !!reader?._internalReader?._readAloudManager?.active,
    paused: !!reader?._internalReader?._readAloudManager?.paused,
    waitedMs: reader ? 24000 - (deadline - Date.now()) : null,
  };
  if (!out.reader.found) throw new Error('fixture reader did not open');
  // Snapshot the open session's voice state once: the Player is still idle.
  const ir = reader._internalReader;
  const m = Components.utils.waiveXrays(ir._readAloudManager);
  out.popupBefore = !!ir._state?.readAloudState?.popupOpen;
  ir.toggleReadAloudPopup(true);
  const until = Date.now() + 12000;
  while (Date.now() < until && !m.active) await new Promise((r) => setTimeout(r, 250));
  out.managerActive = !!m.active;
  out.managerPaused = !!m.paused;
  out.voiceCount = Components.utils.waiveXrays(m._allVoices || []).length;
  // Pick the first available local en-US System voice from the catalog.
  const arr0 = Components.utils.waiveXrays(m._allVoices || []);
  let wanted = null;
  for (let i = 0; i < (arr0?.length || 0); i++) {
    const v = Components.utils.waiveXrays(arr0[i]);
    const id = String(v?.id ?? '');
    if (id.startsWith('system::') && String(v?.language ?? '').startsWith('en-US')) { wanted = id; break; }
  }
  if (!wanted) throw new Error('no en-US System voice in the catalog');
  try { await m.selectTier('local'); } catch (e) { out.tierError = String(e); }
  try { await m.selectVoice(wanted); } catch (e) { out.voiceError = String(e); }
  out.selectedVoiceID = m.selectedVoiceID ?? null;
  out.voiceNow = m._voice?.id ?? null;
  out.popupStill = !!ir._state?.readAloudState?.popupOpen;
  const memAfter = Services.prefs.getStringPref(P + 'readAloud.memory', null);
  S.memoryAfterVoicePick = memAfter ? memAfter.length : null;
  let memoryVoice = null;
  try { memoryVoice = JSON.parse(memAfter || 'null')?.voice?.id ?? null; } catch (e) {}
  out.memoryVoiceAfter = memoryVoice;
  // The Player stays paused and open for the guard steps that follow.
  out.sessionForGuard = { active: !!m.active, paused: !!m.paused, popupOpen: !!ir._state?.readAloudState?.popupOpen };
  Zotero.getMainWindow().minimize();
  out.windowStateAfter = Zotero.getMainWindow().windowState;
  return JSON.stringify(out, null, 1);
})()
