// Issue #280, case item 6.2. A delayed local Kokoro catalog keeps the saved
// Document voice unavailable while a different ready Provider is drafted.
// Closing the idle Player must stay silent when the saved voice becomes ready;
// an explicit reopen then admits the saved voice and makes its first request.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const params = run.params || {};
  const p = Services.prefs;
  const P = 'extensions.zotero.zotero-tts.';
  const nativeName = 'extensions.zotero.reader.readAloudVoices';
  const prefNames = [
    'readAloud.volume', 'readAloud.memory', 'readAloud.defaultVoice',
    'cacheAudio', 'system.enabled', 'local.enabled', 'local.engine', 'local.baseURL',
    'local.voice', 'local.headers', 'compatible.enabled', 'compatible.baseURL',
    'compatible.apiKey', 'compatible.model', 'compatible.voices', 'compatible.headers',
  ];
  const wu = Components.utils.waiveXrays;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const out = { item: 'entry-language-picks-6.2-issue280', status: 'FAIL' };
  const snap = (full) => {
    const type = p.getPrefType(full);
    const value = type === 32 ? p.getStringPref(full)
      : type === 64 ? p.getIntPref(full)
      : type === 128 ? p.getBoolPref(full) : null;
    return { type, value, hasUserValue: p.prefHasUserValue(full) };
  };
  const restore = (full, saved) => {
    if (saved.hasUserValue) {
      if (saved.type === 32) p.setStringPref(full, saved.value);
      else if (saved.type === 64) p.setIntPref(full, saved.value);
      else if (saved.type === 128) p.setBoolPref(full, saved.value);
      else throw new Error('unknown pref type for restore');
    } else if (p.prefHasUserValue(full)) p.clearUserPref(full);
  };
  const current = (full) => {
    const type = p.getPrefType(full);
    return { type, value: type === 32 ? p.getStringPref(full)
      : type === 64 ? p.getIntPref(full)
      : type === 128 ? p.getBoolPref(full) : null,
      hasUserValue: p.prefHasUserValue(full) };
  };
  const same = (a, b) => a.type === b.type && a.value === b.value && a.hasUserValue === b.hasUserValue;
  const stats = async () => JSON.parse((await Zotero.HTTP.request('GET', params.serverURL + '/__stats', { timeout: 5000 })).responseText);
  const waitFor = async (test, timeout, step = 100) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = await test();
      if (value) return value;
      await sleep(step);
    }
    return await test();
  };
  const readerFor = (id) => (Zotero.Reader._readers || []).find((entry) => entry.itemID === id) || null;
  let fixture = null, itemID = null, reader = null, host = null, hostBefore = null;
  let snapshots = null, nativeBefore = null, pulseBefore = null, documentVoiceBefore = null;
  let documentVoiceName = null, positionRowsBefore = null, changed = false, readerStatesBefore = [];
  try {
    if (!params.fixturePath || !params.serverURL) throw new Error('fixturePath and serverURL are required');
    readerStatesBefore = (Zotero.Reader._readers || []).map((entry) => ({
      itemID: entry.itemID,
      selected: entry._internalReader?._readAloudManager?.selectedVoiceID ?? null,
      active: !!entry._internalReader?._readAloudManager?.active,
      paused: !!entry._internalReader?._readAloudManager?.paused,
      popupOpen: !!entry._internalReader?._state?.readAloudState?.popupOpen,
    }));
    if (readerStatesBefore.some((entry) => entry.active)) throw new Error('pre-existing reader session is active; stop before changing shared memory');
    const posSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    if (posSync.folder !== false) throw new Error('WebDAV folder must be isolated before this check');
    snapshots = Object.fromEntries(prefNames.map((name) => [name, snap(P + name)]));
    nativeBefore = snap(nativeName);
    pulseBefore = snap(P + 'documentVoiceChanged');
    positionRowsBefore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position()).database?.rows ?? null;
    if (!Number.isInteger(positionRowsBefore)) throw new Error('position row baseline unavailable');
    host = Zotero.getMainWindow();
    hostBefore = { state: host.windowState, x: host.screenX, y: host.screenY, width: host.outerWidth, height: host.outerHeight,
      tabID: host.Zotero_Tabs?.selectedID ?? null };

    const title = params.fixtureTitle || 'ZTTS 280 idle draft ' + Date.now();
    const item = await Zotero.Attachments.importFromFile({ file: params.fixturePath, libraryID: Zotero.Libraries.userLibraryID, title });
    fixture = typeof item === 'number' ? Zotero.Items.get(item) : item;
    if (!fixture?.id || !fixture.key) throw new Error('fixture import returned no identity');
    itemID = fixture.id;
    documentVoiceName = P + 'documentVoices.user/' + fixture.key;
    documentVoiceBefore = snap(documentVoiceName);
    if (documentVoiceBefore.hasUserValue) throw new Error('fresh fixture already has a document voice record');
    const serverStats = await stats();
    if (!Number.isInteger(serverStats.listRequests) || serverStats.listRequests !== 0) throw new Error('catalog fixture server was used before this case');
    const fixtureVoice = JSON.parse((await Zotero.HTTP.request('GET', params.serverURL + '/__fixture', { timeout: 5000 })).responseText);
    if (fixtureVoice.voice !== 'af_bella' || fixtureVoice.language !== 'en-US') throw new Error('local fixture voice identity changed');

    changed = true;
    p.setIntPref(P + 'readAloud.volume', 0);
    p.setBoolPref(P + 'system.enabled', true);
    p.setBoolPref(P + 'local.enabled', true);
    p.setStringPref(P + 'local.engine', 'kokoro');
    p.setStringPref(P + 'local.baseURL', params.serverURL);
    p.setStringPref(P + 'local.voice', 'af_bella');
    p.setStringPref(P + 'local.headers', '');
    p.setBoolPref(P + 'compatible.enabled', true);
    p.setStringPref(P + 'compatible.baseURL', params.serverURL);
    p.setStringPref(P + 'compatible.apiKey', '');
    p.setStringPref(P + 'compatible.model', 'fixture');
    p.setStringPref(P + 'compatible.voices', 'ready-provider-voice');
    p.setStringPref(P + 'compatible.headers', '');
    // Memory points at a listed, free System voice before any popup opens.
    // The fresh fixture's manual Local voice remains the saved document choice.
    const system = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
    const memoryVoice = (system.voices || []).find((entry) => /^en-US$/i.test(String(entry.lang)))
      || (system.voices || []).find((entry) => /^en(?:-|$)/i.test(String(entry.lang)));
    if (!memoryVoice?.id || !memoryVoice.lang) throw new Error('no listed local System voice for the pre-session memory safeguard');
    p.setStringPref(P + 'readAloud.memory', JSON.stringify({ voice: { id: 'system::' + memoryVoice.id, lang: memoryVoice.lang } }));
    const pulseValue = pulseBefore.type === 32 ? Number(pulseBefore.value || 0) : 0;
    p.setStringPref(P + 'documentVoices.user/' + fixture.key, JSON.stringify({
      voice: { id: 'local::af_bella', lang: 'en-US' }, manual: true, ts: Date.now(),
    }));
    p.setStringPref(P + 'documentVoiceChanged', String(pulseValue + 1));

    host.restore();
    const opened = Zotero.Reader.open(itemID);
    if (opened?.then) await opened;
    reader = await waitFor(() => {
      const found = readerFor(itemID);
      return found?._internalReader?._readAloudManager && found?._iframeWindow ? found : null;
    }, 24000, 200);
    if (!reader) throw new Error('idle-draft fixture reader did not initialize');
    if (reader.tabID) host.Zotero_Tabs.select(reader.tabID);
    const ir = reader._internalReader;
    const manager = ir._readAloudManager;
    const index = (Zotero.Reader._readers || []).indexOf(reader);
    const voiceState = () => JSON.parse(Zotero.ZoteroTTS.diagnostics.voiceSwitch(undefined, index)).readers[index];
    const saved = JSON.parse(await Zotero.ZoteroTTS.diagnostics.documentVoices());
    out.savedBeforeOpen = saved.readers.find((entry) => entry.key === 'user/' + fixture.key)?.saved ?? null;
    if (out.savedBeforeOpen?.voice?.id !== 'local::af_bella' || out.savedBeforeOpen.manual !== true) throw new Error('fixture saved voice was not independently visible');

    ir.toggleReadAloudPopup(true);
    const f = await waitFor(() => {
      const frame = wu(reader._iframeWindow.document.getElementById('ztts-player-frame'));
      if (!frame?.contentWindow) return null;
      const frameWindow = wu(frame.contentWindow);
      return frameWindow.document ? { frame, frameWindow, doc: wu(frameWindow.document) } : null;
    }, 5000, 100);
    if (!f) throw new Error('Player frame did not mount');
    const pending = await waitFor(async () => {
      const value = await stats();
      return value.listPending > 0 ? value : null;
    }, 10000, 100);
    if (!pending) throw new Error('saved voice catalog did not enter its controlled pending state');
    if (manager.active) throw new Error('fixture manager activated before the idle draft was made');
    const initialAudio = pending.synthesis.length;
    if (initialAudio !== 0) throw new Error('a synthesis request occurred before the idle draft was made');

    // The Compatible provider is already ready from its configured static
    // voice list. Pick only the entry; leaving its voice blank creates a draft.
    await f.frameWindow.zttsCommand('provider', 'compatible');
    const draft = await waitFor(() => {
      const state = voiceState();
      return state.player?.provider === 'compatible' && state.player?.chooseVoice === true ? state : null;
    }, 3000, 80);
    out.idleDraft = draft ? { selected: draft.selected, paused: draft.paused, player: draft.player, draft: draft.handoff?.draft ?? null, active: manager.active } : null;
    if (!draft || draft.player.voice !== '' || manager.active || (await stats()).synthesis.length !== initialAudio) throw new Error('idle Provider draft did not remain silent and inactive');

    await f.frameWindow.zttsCommand('close');
    const closed = await waitFor(() => !ir._state?.readAloudState?.popupOpen && !manager.active, 5000, 100);
    if (!closed) throw new Error('idle Player did not close cleanly');
    await Zotero.HTTP.request('GET', params.serverURL + '/__release', { timeout: 5000 });
    const catalogFinished = await waitFor(async () => {
      const value = await stats();
      return value.listPending === 0 && value.listResponses > 0 ? value : null;
    }, 8000, 100);
    if (!catalogFinished) throw new Error('delayed voice catalog did not complete after close');
    await sleep(300);
    const whileClosed = await stats();
    out.afterCatalogWhileClosed = {
      listRequests: whileClosed.listRequests,
      listResponses: whileClosed.listResponses,
      synthesisCount: whileClosed.synthesis.length,
      managerActive: manager.active,
      popupOpen: !!ir._state?.readAloudState?.popupOpen,
    };
    if (whileClosed.synthesis.length !== initialAudio || manager.active || ir._state?.readAloudState?.popupOpen) throw new Error('catalog completion started audio or reopened the idle Player');

    try { reader._iframeWindow.document.notifyUserGestureActivation(); } catch {}
    await f.frameWindow.zttsCommand('open');
    const admitted = await waitFor(async () => {
      const state = voiceState();
      const currentStats = await stats();
      return state.selected === 'local::af_bella' && state.player?.chooseVoice === false
        && currentStats.synthesis.length > initialAudio ? { state, stats: currentStats } : null;
    }, 12000, 120);
    out.afterExplicitReopen = admitted ? {
      selected: admitted.state.selected,
      player: admitted.state.player,
      paused: admitted.state.paused,
      firstSynthesis: admitted.stats.synthesis[initialAudio] ?? null,
      synthesisCount: admitted.stats.synthesis.length,
    } : null;
    out.status = !!admitted && admitted.stats.synthesis[initialAudio]?.voice === 'af_bella' ? 'PASS' : 'FAIL';
  } catch (error) {
    out.error = String(error?.message ?? error).replaceAll(params.serverURL || '\u0000', '<local fixture server>');
  } finally {
    try {
      const current = itemID ? readerFor(itemID) : null;
      if (current?._internalReader?._state?.readAloudState?.popupOpen) current._internalReader.toggleReadAloudPopup(false);
    } catch (error) { out.closePlayerError = String(error); }
    const closeUntil = Date.now() + 7000;
    while (itemID && readerFor(itemID) && Date.now() < closeUntil) {
      try { if (readerFor(itemID)?.tabID) Zotero_Tabs.close(readerFor(itemID).tabID); } catch {}
      await sleep(100);
    }
    try { if (itemID && Zotero.Items.get(itemID)) await Zotero.Items.get(itemID).eraseTx(); } catch (error) { out.eraseError = String(error); }
    if (changed && snapshots) {
      for (const name of prefNames.filter((name) => name !== 'readAloud.memory')) {
        try { restore(P + name, snapshots[name]); } catch (error) { (out.restoreErrors ||= []).push(name + ': ' + String(error)); }
      }
      try { if (documentVoiceBefore) restore(documentVoiceName, documentVoiceBefore); } catch (error) { (out.restoreErrors ||= []).push('fixture document voice: ' + String(error)); }
      try { if (pulseBefore) restore(P + 'documentVoiceChanged', pulseBefore); } catch (error) { (out.restoreErrors ||= []).push('documentVoiceChanged: ' + String(error)); }
      try { if (nativeBefore) restore(nativeName, nativeBefore); } catch (error) { (out.restoreErrors ||= []).push('reader.readAloudVoices: ' + String(error)); }
      try { restore(P + 'readAloud.memory', snapshots['readAloud.memory']); } catch (error) { (out.restoreErrors ||= []).push('readAloud.memory: ' + String(error)); }
    }
    try { if (hostBefore?.tabID) host.Zotero_Tabs.select(hostBefore.tabID); } catch {}
    try {
      if (host && host.windowState !== 2) {
        host.restore();
        host.moveTo(hostBefore.x, hostBefore.y);
        host.resizeTo(hostBefore.width, hostBefore.height);
        if (hostBefore.state === 3) host.maximize();
      }
      host?.minimize();
    } catch {}
    let voiceListIdle = false;
    try {
      let consecutive = 0;
      const untilIdle = Date.now() + 5000;
      while (Date.now() < untilIdle && consecutive < 2) {
        const states = JSON.parse(await Zotero.ZoteroTTS.diagnostics.liveVoiceList());
        const known = states.filter((entry) => entry !== null);
        consecutive = known.every((entry) => entry.loading === 0) ? consecutive + 1 : 0;
        if (consecutive < 2) await sleep(150);
      }
      voiceListIdle = consecutive >= 2;
    } catch {}
    try {
      const pos = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position()).database?.rows ?? null;
      const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
      const documentNow = documentVoiceName ? current(documentVoiceName) : null;
      out.cleanup = {
        fixtureGone: !itemID || !Zotero.Items.get(itemID),
        readerGone: !itemID || !readerFor(itemID),
        preparedReadersPreserved: (() => {
          const now = Zotero.Reader._readers || [];
          return now.length === readerStatesBefore.length && readerStatesBefore.every((before) => {
            const entry = now.find((candidate) => candidate.itemID === before.itemID);
            const manager = entry?._internalReader?._readAloudManager;
            return !!entry && (manager?.selectedVoiceID ?? null) === before.selected
              && !!manager?.active === before.active && !!manager?.paused === before.paused
              && !!entry._internalReader?._state?.readAloudState?.popupOpen === before.popupOpen;
          });
        })(),
        positionRowsRestored: pos === positionRowsBefore,
        webdavFolderOff: sync.folder === false,
        voiceListIdle,
        minimized: host?.windowState === 2,
        fixtureVoiceRestored: !!documentVoiceBefore && same(documentNow, documentVoiceBefore),
        prefsRestored: !!snapshots && prefNames.every((name) => same(current(P + name), snapshots[name]))
          && same(current(nativeName), nativeBefore) && same(current(P + 'documentVoiceChanged'), pulseBefore),
      };
    } catch (error) { out.cleanupError = String(error?.message ?? error); }
  }
  if (!out.cleanup || Object.values(out.cleanup).some((value) => value === false) || out.restoreErrors?.length) out.status = 'FAIL';
  return JSON.stringify(out, null, 1);
})()
