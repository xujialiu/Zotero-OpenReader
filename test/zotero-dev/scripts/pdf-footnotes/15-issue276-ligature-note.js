// Issue #276: the supplied three-page PDF contains a tagged “A final note.”
// whose `fi` is one PDF.js glyph. A local silent OpenAI-compatible server
// counts only safe request metadata; no paid voice or audible playback.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const baseline = state.acceptance269276?.prefs;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'pdf-footnotes-276-ligature', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const setString = (key, value) => Services.prefs.setStringPref(P + key, value);
  const setBool = (key, value) => Services.prefs.setBoolPref(P + key, value);
  const setInt = (key, value) => Services.prefs.setIntPref(P + key, value);
  const restore = (key) => {
    const saved = baseline?.[P + key] ?? state.pdf276LocalPrefs?.[key];
    if (!saved) throw new Error('baseline missing ' + key);
    if (!saved.hasUserValue) {
      if (Services.prefs.prefHasUserValue(P + key)) Services.prefs.clearUserPref(P + key);
    } else if (saved.type === 32) Services.prefs.setStringPref(P + key, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(P + key, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(P + key, saved.value);
  };
  const safeError = (error) => String(error?.message ?? error)
    .replaceAll(params.stubBaseURL, '<local OpenAI-compatible stub>')
    .replaceAll(params.ligaturePdfPath, '<supplied ligature PDF>')
    .replace(/https?:\/\/[^\s"']+/g, '<url>');
  const stats = async () => JSON.parse((await Zotero.HTTP.request('GET', params.stubBaseURL + '/__stats', { timeout: 5000 })).responseText);
  const resetStats = async () => await Zotero.HTTP.request('GET', params.stubBaseURL + '/__reset', { timeout: 5000 });
  const counts = (value) => ({
    total: value.requests.length,
    exactNote: value.requests.filter((request) => request.exactNote).length,
    containsFi: value.requests.filter((request) => request.containsFi).length,
    ordinaryParagraph: value.requests.filter((request) => request.ordinaryParagraph).length,
    inputLengths: value.requests.map((request) => request.inputLength),
  });
  const readBackend = async () => {
    const d = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
    return d.backendAfter ?? d.backend ?? null;
  };
  let item = null;
  let itemID = null;
  let reader = null;
  let touched = false;
  let settingsWindow = null;
  try {
    if (!baseline) throw new Error('acceptance baseline is missing');
    const named = ['readAloud.skipPdfFootnotes', 'readAloud.skipPdfFootnoteMarkers', 'readAloud.defaultVoice',
      'readAloud.memory', 'readAloud.volume', 'cacheAudio', 'readAloud.prefetchCustom',
      'readAloud.prefetchSentences', 'readAloud.prefetchRequests', 'readAloud.replacements',
      'compatible.enabled', 'compatible.baseURL', 'compatible.apiKey', 'compatible.model',
      'compatible.voices', 'compatible.headers'];
    state.pdf276LocalPrefs = Object.fromEntries(named.map((key) => {
      const name = P + key;
      const type = Services.prefs.getPrefType(name);
      const value = type === 32 ? Services.prefs.getStringPref(name)
        : type === 64 ? Services.prefs.getIntPref(name)
        : type === 128 ? Services.prefs.getBoolPref(name) : null;
      return [key, { type, hasUserValue: Services.prefs.prefHasUserValue(name), value }];
    }));
    out.webdavFolderOffAtStart = Services.prefs.getBoolPref(P + 'webdav.enabled', true) === false;
    out.volumeMutedAtStart = Services.prefs.getIntPref(P + 'readAloud.volume', 0) === 0;
    out.zoteroTiersOff = Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true) === false
      && Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true) === false;
    if (!out.webdavFolderOffAtStart || !out.volumeMutedAtStart || !out.zoteroTiersOff) throw new Error('WebDAV, mute or no-paid-tier precondition changed');

    const voiceId = 'compatible::cache-test-voice';
    touched = true;
    setBool('compatible.enabled', true);
    setString('compatible.baseURL', params.stubBaseURL);
    setString('compatible.apiKey', '');
    setString('compatible.headers', '');
    setString('compatible.model', 'pdf-footnote-test');
    setString('compatible.voices', 'cache-test-voice');
    setString('readAloud.defaultVoice', JSON.stringify({ id: voiceId, lang: 'mul' }));
    setString('readAloud.memory', voiceId);
    setString('readAloud.replacements', '[]');
    setBool('cacheAudio', false);
    setBool('readAloud.prefetchCustom', true);
    setInt('readAloud.prefetchSentences', 3);
    setInt('readAloud.prefetchRequests', 1);
    setBool('readAloud.skipPdfFootnoteMarkers', false);

    const host = Zotero.getMainWindow();
    host.restore();
    const fixture = await Zotero.Attachments.importFromFile({
      file: params.ligaturePdfPath,
      libraryID: Zotero.Libraries.userLibraryID,
      title: 'ZTTS 276 ligature note ' + Date.now(),
    });
    item = fixture;
    itemID = typeof item === 'number' ? item : item.id;
    const openPass = async (skipNotes) => {
      setBool('readAloud.skipPdfFootnotes', skipNotes);
      reader = null;
      await Zotero.Reader.open(itemID);
      const openDeadline = Date.now() + 24000;
      while (Date.now() < openDeadline) {
        const list = Zotero.Reader._readers ?? [];
        for (let i = 0; i < list.length; i++) if (list[i].itemID === itemID) reader = list[i];
        if (reader?._internalReader?._readAloudManager && reader._iframeWindow) break;
        await sleep(250);
      }
      if (!reader?._internalReader?._readAloudManager) throw new Error('ligature fixture reader did not initialize');
      const ir = reader._internalReader;
      const manager = Components.utils.waiveXrays(ir._readAloudManager);
      await ir.toggleReadAloudPopup(true);
      const activeDeadline = Date.now() + 12000;
      while (Date.now() < activeDeadline && !manager.active) await sleep(150);
      if (!manager.active) throw new Error('reader did not activate the local voice session');
      if (!manager.paused) {
        ir.toggleReadAloudPaused();
        const pauseDeadline = Date.now() + 5000;
        while (Date.now() < pauseDeadline && !manager.paused) await sleep(100);
      }
      if (manager.selectedVoiceID !== voiceId) {
        const voices = Components.utils.waiveXrays(manager._allVoices ?? []);
        let found = false;
        for (let i = 0; i < voices.length; i++) if (Components.utils.waiveXrays(voices[i])?.id === voiceId) found = true;
        if (!found) throw new Error('local Compatible voice was not listed in the fixture player');
        await manager.selectTier('compatible');
        await manager.selectVoice(voiceId);
        if (!manager.paused) { ir.toggleReadAloudPaused(); await sleep(250); }
      }

      const source = Components.utils.waiveXrays(ir._readAloudSegments?.segments ?? []);
      let note = null, ordinary = null, noteIndex = -1, ordinaryIndex = -1;
      for (let i = 0; i < source.length; i++) {
        const seg = Components.utils.waiveXrays(source[i]);
        const text = String(seg?.text ?? '').trim();
        if (text === 'A final note.') { note = seg; noteIndex = i; }
        if (text.includes('An ordinary line continues here.')) { ordinary = seg; ordinaryIndex = i; }
      }
      if (!note || !ordinary) throw new Error('note or ordinary paragraph segment was not found');

      let pdfGlyphFiCount = null;
      let pdfGlyphProbeError = null;
      try {
        const view = Components.utils.waiveXrays(ir._primaryView);
        const iframe = Components.utils.waiveXrays(view?._iframeWindow);
        const pdf = Components.utils.waiveXrays(iframe?.PDFViewerApplication?.pdfDocument);
        const page = Components.utils.waiveXrays(await pdf.getPage(1));
        const options = Components.utils.cloneInto({ includeMarkedContent: true }, pdf);
        const content = Components.utils.waiveXrays(await page.getTextContent(options));
        pdfGlyphFiCount = 0;
        const items = content.items ?? [];
        for (let i = 0; i < items.length; i++) {
          const chars = Components.utils.waiveXrays(items[i])?.chars ?? [];
          for (let j = 0; j < chars.length; j++) if (String(Components.utils.waiveXrays(chars[j])?.c ?? '') === 'fi') pdfGlyphFiCount++;
        }
      } catch (error) { pdfGlyphProbeError = safeError(error); }

      const deadline = Date.now() + 30000;
      let engineReader = null, footnoteState = null, prefetchOpen = null;
      while (Date.now() < deadline) {
        const engine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
        engineReader = (engine.readers ?? []).find((entry) => entry.itemID === itemID) ?? null;
        footnoteState = engineReader?.session?.pdfFootnotes ?? null;
        prefetchOpen = engineReader?.session?.prefetch?.open ?? 0;
        const noteMarksReady = !skipNotes || (footnoteState?.checked >= 1 && footnoteState?.pending === 0
          && footnoteState?.omitted >= 1 && (note.openReaderFootnotes?.notes?.length ?? 0) === note.text.length);
        if (prefetchOpen === 0 && noteMarksReady) break;
        await sleep(200);
      }
      const noteMarks = note.openReaderFootnotes?.notes?.length ?? 0;
      const iface = ir._readAloudRemoteInterface;
      if (!iface) throw new Error('reader remote interface missing');
      return { ir, manager, note, ordinary, noteIndex, ordinaryIndex, noteMarks, footnoteState, prefetchOpen, pdfGlyphFiCount, pdfGlyphProbeError, iface };
    };

    const voice = { id: voiceId, locale: 'mul' };
    // Off: the note's exact text reaches the local synthesis boundary.
    const off = await openPass(false);
    await resetStats();
    const noteOff = await off.iface.getAudio(off.note, voice, { held: false });
    const offStats = await stats();
    out.skipOff = {
      sourceText: String(off.note.text).trim(),
      speechText: noteOff.speechText ?? null,
      audioBytes: noteOff.audio?.size ?? null,
      requestCounts: counts(offStats),
      pdfGlyphFiCount: off.pdfGlyphFiCount,
      pdfGlyphProbeError: off.pdfGlyphProbeError,
    };
    out.skipOff.pass = out.skipOff.sourceText === 'A final note.'
      && out.skipOff.speechText === 'A final note.'
      && out.skipOff.audioBytes > 0 && out.skipOff.requestCounts.exactNote === 1
      && out.skipOff.requestCounts.containsFi === 1 && (out.skipOff.pdfGlyphFiCount ?? 0) >= 1;
    try { off.ir.toggleReadAloudPopup(false); } catch {}
    const closeOff = Date.now() + 5000;
    while (Date.now() < closeOff && off.manager.active) await sleep(100);
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const goneOff = Date.now() + 5000;
    while (Date.now() < goneOff && (Zotero.Reader._readers ?? []).some((entry) => { try { return entry.itemID === itemID; } catch { return false; } })) await sleep(100);
    reader = null;

    // On: the whole Note span, including the PDF.js `fi` glyph, is omitted;
    // the ordinary paragraph immediately above it still reaches synthesis.
    const on = await openPass(true);
    await resetStats();
    const noteOn = await on.iface.getAudio(on.note, voice, { held: false });
    const ordinaryOn = await on.iface.getAudio(on.ordinary, voice, { held: false });
    const onStats = await stats();
    const playerSegments = Components.utils.waiveXrays(on.manager.segments ?? []);
    let ordinaryVisibleInPlayer = false;
    for (let i = 0; i < playerSegments.length; i++) {
      if (String(Components.utils.waiveXrays(playerSegments[i])?.text ?? '').includes('An ordinary line continues here.')) ordinaryVisibleInPlayer = true;
    }
    out.skipOn = {
      sourceText: String(on.note.text).trim(),
      wholeNoteCodeUnitsMarked: on.noteMarks,
      noteCodeUnits: String(on.note.text).length,
      noteNonWhitespaceCodeUnits: String(on.note.text).replace(/\s/g, '').length,
      noteSpeechText: noteOn.speechText ?? null,
      noteAudioBytes: noteOn.audio?.size ?? null,
      ordinarySpeechContainsText: String(ordinaryOn.speechText ?? '').includes('An ordinary line continues here.'),
      ordinaryAudioBytes: ordinaryOn.audio?.size ?? null,
      ordinaryVisibleInPlayer,
      pdfGlyphFiCount: on.pdfGlyphFiCount,
      pdfGlyphProbeError: on.pdfGlyphProbeError,
      requestCounts: counts(onStats),
      footnoteState: on.footnoteState,
      prefetchOpenAfterWarmup: on.prefetchOpen,
    };
    out.skipOn.pass = out.skipOn.sourceText === 'A final note.'
      && out.skipOn.noteCodeUnits === 13
      && out.skipOn.wholeNoteCodeUnitsMarked === out.skipOn.noteNonWhitespaceCodeUnits
      && out.skipOn.noteSpeechText === '' && out.skipOn.noteAudioBytes > 0
      && out.skipOn.requestCounts.exactNote === 0 && out.skipOn.requestCounts.containsFi === 0
      && out.skipOn.ordinarySpeechContainsText && out.skipOn.ordinaryAudioBytes > 0
      && out.skipOn.requestCounts.ordinaryParagraph >= 1 && out.skipOn.ordinaryVisibleInPlayer
      && (out.skipOn.pdfGlyphFiCount ?? 0) >= 1;
    out.ok = out.skipOff.pass && out.skipOn.pass;
  } catch (error) {
    out.error = safeError(error);
  } finally {
    try { reader?._internalReader?.toggleReadAloudPopup(false); } catch {}
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const closeReaderUntil = Date.now() + 5000;
    while (itemID && (Zotero.Reader._readers ?? []).some((entry) => { try { return entry.itemID === itemID; } catch { return false; } }) && Date.now() < closeReaderUntil) await sleep(100);
    reader = null;
    if (item) {
      try { const id = typeof item === 'number' ? item : item.id; await Zotero.Items.get(id)?.eraseTx(); } catch {}
    }
    if (touched) {
      for (const key of ['readAloud.skipPdfFootnotes', 'readAloud.skipPdfFootnoteMarkers', 'readAloud.defaultVoice',
        'readAloud.volume', 'cacheAudio', 'readAloud.prefetchCustom', 'readAloud.prefetchSentences',
        'readAloud.prefetchRequests', 'readAloud.replacements', 'compatible.enabled', 'compatible.baseURL',
        'compatible.apiKey', 'compatible.model', 'compatible.voices', 'compatible.headers']) {
        try { restore(key); } catch (error) { (out.restoreErrors ??= []).push(key + ': ' + safeError(error)); }
      }
      try {
        const saved = baseline?.['extensions.zotero.reader.readAloudVoices'];
        const name = 'extensions.zotero.reader.readAloudVoices';
        if (saved && !saved.hasUserValue) {
          if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
        } else if (saved?.type === 32) Services.prefs.setStringPref(name, saved.value);
      } catch (error) { (out.restoreErrors ??= []).push('reader.readAloudVoices: ' + safeError(error)); }
      try {
        if (item) {
          const id = typeof item === 'number' ? item : item.id;
          const key = Zotero.Items.get(id)?.key;
          if (key) {
            const voicePref = P + 'documentVoices.user/' + key;
            if (Services.prefs.prefHasUserValue(voicePref)) Services.prefs.clearUserPref(voicePref);
          }
        }
      } catch (error) { (out.restoreErrors ??= []).push('document voice: ' + safeError(error)); }
      try { restore('readAloud.memory'); } catch (error) { (out.restoreErrors ??= []).push('readAloud.memory: ' + safeError(error)); }
    }
    try { settingsWindow = Services.wm.getMostRecentWindow('zotero:pref'); if (settingsWindow) settingsWindow.close(); } catch {}
    const closePaneUntil = Date.now() + 4000;
    while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closePaneUntil) await sleep(100);
    try { const host = Zotero.getMainWindow(); if (host.windowState !== 2) host.minimize(); } catch {}
    await sleep(250);
    try {
      const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
      const posSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
      const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
      const settingsSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
      const prefAudit = Object.entries(state.pdf276LocalPrefs ?? {}).map(([key, saved]) => {
        const name = P + key;
        const type = Services.prefs.getPrefType(name);
        const hasUserValue = Services.prefs.prefHasUserValue(name);
        const value = type === 32 ? Services.prefs.getStringPref(name)
          : type === 64 ? Services.prefs.getIntPref(name)
          : type === 128 ? Services.prefs.getBoolPref(name) : null;
        return { key, valueMatches: type === saved.type && value === saved.value,
          userValueMatches: hasUserValue === saved.hasUserValue };
      });
      const externalSaved = baseline['extensions.zotero.reader.readAloudVoices'];
      const externalName = 'extensions.zotero.reader.readAloudVoices';
      const externalType = Services.prefs.getPrefType(externalName);
      const externalValue = externalType === 32 ? Services.prefs.getStringPref(externalName) : null;
      const externalRestored = !!externalSaved
        && Services.prefs.prefHasUserValue(externalName) === externalSaved.hasUserValue
        && externalType === externalSaved.type && externalValue === externalSaved.value;
      out.cleanup = {
        fixtureGone: !item || !Zotero.Items.get(typeof item === 'number' ? item : item.id),
        prefsValuesRestored: prefAudit.every((entry) => entry.valueMatches),
        prefsUserValueFlagsRestored: prefAudit.every((entry) => entry.userValueMatches),
        externalReadAloudVoicesRestored: externalRestored,
        positionRows: position.database?.rows ?? null,
        positionRowsMatchBaseline: position.database?.rows === state.acceptance269276.positionRows,
        webdavFolderOff: posSync.folder === false,
        transportsQuiet: !posSync.transport?.running && !posSync.shared?.transport?.running
          && !upload.autoUpload?.pending && !settingsSync.transport?.running,
        hostWindowState: Zotero.getMainWindow().windowState,
      };
    } catch (error) { out.cleanupError = safeError(error); }
    out.ok = out.ok && out.cleanup?.fixtureGone === true && out.cleanup?.positionRowsMatchBaseline === true
      && out.cleanup?.webdavFolderOff === true && out.cleanup?.transportsQuiet === true
      && out.cleanup?.prefsValuesRestored === true && out.cleanup?.prefsUserValueFlagsRestored === true
      && out.cleanup?.externalReadAloudVoicesRestored === true
      && out.cleanup?.hostWindowState === 2 && !out.restoreErrors?.length;
  }
  return JSON.stringify(out);
})()
