// Issue #274: both the reader's audio cache and a fresh voice-browser pane
// must ignore an unrelated provider address, then miss when the active
// OpenAI-compatible model changes. Every synthesis is served by a local,
// silent OpenAI-compatible stub; no account or paid provider is involved.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const P = 'extensions.zotero.zotero-tts.';
  const baseline = state.acceptance269276?.prefs;
  const out = { step: 'prefetch-cache-274', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const setString = (key, value) => Services.prefs.setStringPref(P + key, value);
  const setBool = (key, value) => Services.prefs.setBoolPref(P + key, value);
  const restore = (key) => {
    const saved = baseline?.[P + key];
    if (!saved) throw new Error('baseline missing ' + key);
    if (!saved.hasUserValue) {
      if (Services.prefs.prefHasUserValue(P + key)) Services.prefs.clearUserPref(P + key);
    } else if (saved.type === 32) Services.prefs.setStringPref(P + key, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(P + key, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(P + key, saved.value);
  };
  const stats = async () => {
    const reply = await Zotero.HTTP.request('GET', params.stubBaseURL + '/__stats', { timeout: 5000 });
    return JSON.parse(reply.responseText);
  };
  const safeError = (error) => String(error?.message ?? error)
    .replaceAll(params.stubBaseURL, '<local OpenAI-compatible stub>')
    .replace(/https?:\/\/[^\s"']+/g, '<url>');
  let item = null;
  let reader = null;
  let settingsWindow = null;
  let touched = false;
  try {
    if (!baseline) throw new Error('acceptance baseline is missing');
    if (Services.prefs.getBoolPref(P + 'fishspeech.enabled', false)) throw new Error('Fish Speech is enabled; unrelated-address precondition is not met');
    out.fishSpeechDisabled = true;
    out.systemEnabledBefore = Services.prefs.getBoolPref(P + 'system.enabled', false);
    out.standardTierOff = Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true) === false;
    out.premiumTierOff = Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true) === false;
    if (!out.standardTierOff || !out.premiumTierOff) throw new Error('a metered Zotero tier is enabled');

    // Keep credentials from the user's compatible-provider settings away
    // from the local stub. These exact values and user flags are restored.
    setBool('compatible.enabled', true);
    setString('compatible.baseURL', params.stubBaseURL);
    setString('compatible.apiKey', '');
    setString('compatible.headers', '');
    setString('compatible.model', 'cache-model-a');
    setString('compatible.voices', 'cache-test-voice');
    setBool('cacheAudio', true);
    touched = true;

    // Page initialization needs a visible host. The reader is a disposable
    // one-sentence PDF; getAudio is called directly, without starting a
    // playback session or touching any existing reader.
    const host = Zotero.getMainWindow();
    host.restore();
    const title = 'ZTTS 274 cache ' + Date.now();
    item = await Zotero.Attachments.importFromFile({
      file: params.cacheFixturePath,
      libraryID: Zotero.Libraries.userLibraryID,
      title,
    });
    const itemID = typeof item === 'number' ? item : item.id;
    const opened = await Zotero.Reader.open(itemID);
    const deadline = Date.now() + 24000;
    while (Date.now() < deadline) {
      const readers = Zotero.Reader._readers ?? [];
      for (let i = 0; i < readers.length; i++) if (readers[i].itemID === itemID) reader = readers[i];
      if (reader?._internalReader?._readAloudRemoteInterface) break;
      await sleep(250);
    }
    if (!reader?._internalReader?._readAloudRemoteInterface) throw new Error('fixture reader remote interface did not initialize');
    out.fixtureReaderReady = true;
    out.readerOpenReturnType = typeof opened;
    host.minimize();

    const iface = reader._internalReader._readAloudRemoteInterface;
    const sentence = 'One unique sentence verifies the OpenAI-compatible audio cache boundary.';
    const voice = { id: 'compatible::cache-test-voice', locale: 'mul' };
    const firstStats = await stats();
    const first = await iface.getAudio(sentence, voice, { held: false });
    const afterFirst = await stats();
    const same = await iface.getAudio(sentence, voice, { held: false });
    const afterSame = await stats();

    // Fish Speech stays disabled. Its address is deliberately changed while
    // the active Compatible provider, model and voice stay the same.
    setString('fishspeech.baseURL', 'http://127.0.0.1:1/unrelated');
    const unrelated = await iface.getAudio(sentence, voice, { held: false });
    const afterUnrelated = await stats();
    setString('compatible.model', 'cache-model-b');
    const changedModel = await iface.getAudio(sentence, voice, { held: false });
    const afterModel = await stats();
    out.readerCache = {
      firstCount: afterFirst.count - firstStats.count,
      afterRepeat: afterSame.count - firstStats.count,
      afterUnrelatedAddress: afterUnrelated.count - firstStats.count,
      afterModelChange: afterModel.count - firstStats.count,
      models: afterModel.requests.slice(firstStats.count).map((request) => request.model),
      inputLength: afterModel.requests[firstStats.count]?.inputLength ?? null,
      audioBytes: [first, same, unrelated, changedModel].map((result) => result?.audio?.size ?? null),
      allRequestsSucceeded: [first, same, unrelated, changedModel].every((result) => result?.audio?.size > 0 && !result?.error),
    };

    // A newly opened settings pane owns a fresh sample map. Count its first
    // sample, the hit after the unrelated address change, and the miss after
    // changing the active model. The sample audio is silent.
    host.restore();
    settingsWindow = Services.wm.getMostRecentWindow('zotero:pref');
    if (settingsWindow) {
      settingsWindow.close();
      const closeUntil = Date.now() + 4000;
      while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closeUntil) await sleep(100);
    }
    setString('compatible.model', 'cache-model-a');
    setString('fishspeech.baseURL', baseline[P + 'fishspeech.baseURL'].value);
    Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
    const paneDeadline = Date.now() + 12000;
    while (Date.now() < paneDeadline) {
      settingsWindow = Services.wm.getMostRecentWindow('zotero:pref');
      if (settingsWindow?.Zotero_Preferences) {
        try { await settingsWindow.Zotero_Preferences.navigateToPane('zotero-tts-pane'); } catch {}
        if (settingsWindow.document.getElementById('ztts-provider-openai-official')) break;
      }
      await sleep(200);
    }
    if (!settingsWindow?.document.getElementById('ztts-provider-openai-official')) throw new Error('settings pane did not become ready');
    settingsWindow.focus();
    const doc = settingsWindow.document;
    const listingDeadline = Date.now() + 20000;
    while (Date.now() < listingDeadline) {
      const status = doc.getElementById('ztts-voices-status')?.textContent ?? '';
      if (status && !/listing voices/i.test(status)) break;
      await sleep(200);
    }
    const tier = Array.from(doc.getElementById('ztts-voices-tiers')?.querySelectorAll('button') ?? [])
      .find((button) => /OpenAI Compatible/.test(button.textContent ?? ''));
    if (!tier) throw new Error('OpenAI Compatible tier was not listed');
    tier.click();
    await sleep(250);
    const locale = Array.from(doc.getElementById('ztts-voices-locales')?.querySelectorAll('button') ?? [])
      .find((button) => /Multilingual/.test(button.textContent ?? ''));
    if (locale) { locale.click(); await sleep(250); }
    const findPlay = () => {
      const list = doc.getElementById('ztts-voices-list');
      const row = Array.from(list?.children ?? []).find((candidate) => (candidate.textContent ?? '').includes('cache-test-voice'));
      return row?.querySelector('button') ?? null;
    };
    const playSample = async () => {
      const button = findPlay();
      if (!button) throw new Error('local sample row was not found');
      const beforeGlyph = button.textContent;
      button.click();
      let sawBusy = false;
      const end = Date.now() + 12000;
      while (Date.now() < end) {
        await sleep(100);
        const current = findPlay();
        const glyph = current?.textContent ?? '';
        if (glyph !== '▶') sawBusy = true;
        if (sawBusy && glyph === '▶') return { beforeGlyph, sawBusy, ended: true };
      }
      return { beforeGlyph, sawBusy, ended: false, glyph: findPlay()?.textContent ?? null };
    };
    const sampleStart = await stats();
    out.sampleFirstTrace = await playSample();
    const sampleAfterFirst = await stats();
    setString('fishspeech.baseURL', 'http://127.0.0.1:1/unrelated');
    out.sampleUnrelatedTrace = await playSample();
    const sampleAfterUnrelated = await stats();
    setString('compatible.model', 'cache-model-b');
    out.sampleModelTrace = await playSample();
    const sampleAfterModel = await stats();
    out.voiceBrowserSample = {
      firstCount: sampleAfterFirst.count - sampleStart.count,
      afterUnrelatedAddress: sampleAfterUnrelated.count - sampleStart.count,
      afterModelChange: sampleAfterModel.count - sampleStart.count,
      models: sampleAfterModel.requests.slice(sampleStart.count).map((request) => request.model),
    };
    out.ok = out.readerCache.firstCount === 1
      && out.readerCache.afterRepeat === 1
      && out.readerCache.afterUnrelatedAddress === 1
      && out.readerCache.afterModelChange === 2
      && out.readerCache.models.join(',') === 'cache-model-a,cache-model-b'
      && out.readerCache.allRequestsSucceeded
      && out.voiceBrowserSample.firstCount === 1
      && out.voiceBrowserSample.afterUnrelatedAddress === 1
      && out.voiceBrowserSample.afterModelChange === 2
      && out.voiceBrowserSample.models.join(',') === 'cache-model-a,cache-model-b';
  } catch (error) {
    out.error = safeError(error);
  } finally {
    // Close only the disposable fixture and the test pane, then erase it.
    try { reader?._internalReader?.toggleReadAloudPopup(false); } catch {}
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const closeReaderUntil = Date.now() + 5000;
    while (reader && (Zotero.Reader._readers ?? []).some((candidate) => candidate.itemID === reader.itemID) && Date.now() < closeReaderUntil) await sleep(100);
    if (item) {
      try {
        const itemID = typeof item === 'number' ? item : item.id;
        const imported = Zotero.Items.get(itemID);
        if (imported) await imported.eraseTx();
      } catch {}
    }
    try {
      settingsWindow = Services.wm.getMostRecentWindow('zotero:pref');
      if (settingsWindow) settingsWindow.close();
    } catch {}
    const closePaneUntil = Date.now() + 4000;
    while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closePaneUntil) await sleep(100);
    if (touched) {
      for (const key of ['compatible.enabled', 'compatible.baseURL', 'compatible.apiKey', 'compatible.model', 'compatible.voices', 'compatible.headers', 'cacheAudio', 'fishspeech.baseURL']) {
        try { restore(key); } catch (error) { (out.restoreErrors ??= []).push(key + ': ' + safeError(error)); }
      }
    }
    try { Zotero.getMainWindow().minimize(); } catch {}
    try {
      const after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
      out.cleanup = {
        fixtureGone: !item || !Zotero.Items.get(typeof item === 'number' ? item : item.id),
        positionRows: after.database?.rows ?? null,
        positionRowsMatchBaseline: after.database?.rows === state.acceptance269276.positionRows,
        providerPrefsRestored: !touched || ['compatible.enabled', 'compatible.baseURL', 'compatible.apiKey', 'compatible.model', 'compatible.voices', 'compatible.headers', 'cacheAudio', 'fishspeech.baseURL']
          .every((key) => {
            const saved = baseline[P + key];
            return Services.prefs.prefHasUserValue(P + key) === saved.hasUserValue
              && (!saved.hasUserValue || (saved.type === 128 ? Services.prefs.getBoolPref(P + key) : saved.type === 64 ? Services.prefs.getIntPref(P + key) : Services.prefs.getStringPref(P + key)) === saved.value);
          }),
        hostWindowState: Zotero.getMainWindow().windowState,
        webdavFolderOff: Services.prefs.getBoolPref(P + 'webdav.enabled', true) === false,
      };
    } catch (error) { out.cleanupError = safeError(error); }
    out.ok = out.ok && out.cleanup?.fixtureGone === true && out.cleanup?.positionRowsMatchBaseline === true
      && out.cleanup?.providerPrefsRestored === true && out.cleanup?.webdavFolderOff === true
      && !out.restoreErrors?.length;
  }
  return JSON.stringify(out);
})()
