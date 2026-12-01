// Issue #277, item 7: on the generated trailing-note PDF, Next paragraph
// from the first body sentence must land on the last readable sentence in
// both playing and paused states. The same fixture reader is the only tab
// touched; a System voice is selected before its Player opens, and volume is 0.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const params = run.params || {};
  const state = run.state;
  const P = 'extensions.zotero.zotero-tts.';
  const nativeKey = 'extensions.zotero.reader.readAloudVoices';
  const prefNames = [
    'readAloud.skipPdfFootnoteMarkers', 'readAloud.skipPdfFootnotes',
    'readAloud.volume', 'readAloud.memory', 'readAloud.defaultVoice',
    'system.enabled', 'cacheAudio', 'readAloud.prefetchCustom',
    'readAloud.prefetchSentences', 'readAloud.prefetchRequests',
    'documentVoiceChanged',
  ];
  const p = Services.prefs;
  const wu = Components.utils.waiveXrays;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const out = { item: 'pdf-footnotes-7-issue277', status: 'FAIL' };
  let item = null, reader = null, itemID = null, documentVoiceName = null, documentVoiceBefore = null, iface = null, originalGetAudio = null;
  let host = null, hostBefore = null, snapshots = null, nativeBefore = null;
  let positionRowsBefore = null, touched = false, readerIDsBefore = [], readerStatesBefore = [];
  const snap = (name) => {
    const full = name === 'native' ? nativeKey : P + name;
    const type = p.getPrefType(full);
    const value = type === 32 ? p.getStringPref(full)
      : type === 64 ? p.getIntPref(full)
      : type === 128 ? p.getBoolPref(full) : null;
    return { type, value, hasUserValue: p.prefHasUserValue(full) };
  };
  const write = (full, saved) => {
    if (saved.hasUserValue) {
      if (saved.type === 32) p.setStringPref(full, saved.value);
      else if (saved.type === 64) p.setIntPref(full, saved.value);
      else if (saved.type === 128) p.setBoolPref(full, saved.value);
      else throw new Error('cannot restore unknown pref type');
    } else if (p.prefHasUserValue(full)) p.clearUserPref(full);
  };
  const readCurrent = (full) => {
    const type = p.getPrefType(full);
    return { type, value: type === 32 ? p.getStringPref(full)
      : type === 64 ? p.getIntPref(full)
      : type === 128 ? p.getBoolPref(full) : null,
      hasUserValue: p.prefHasUserValue(full) };
  };
  const samePref = (a, b) => a.type === b.type && a.value === b.value && a.hasUserValue === b.hasUserValue;
  const readerFor = () => (Zotero.Reader._readers || []).find((entry) => entry.itemID === itemID) || null;
  const activeText = (manager) => String(wu(manager).activeSegment?.text ?? '').trim();
  const engineEntry = async () => {
    const data = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    return (data.readers || []).find((entry) => entry.itemID === itemID) || null;
  };
  const waitFor = async (test, timeout, step = 100) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const value = await test();
      if (value) return value;
      await sleep(step);
    }
    return await test();
  };
  try {
    if (!params.trailingPdfPath) throw new Error('params.trailingPdfPath is required');
    const posSync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    if (posSync.folder !== false) throw new Error('WebDAV folder must be isolated before this check');
    const existingReaders = Zotero.Reader._readers || [];
    readerIDsBefore = existingReaders.map((entry) => entry.itemID);
    readerStatesBefore = existingReaders.map((entry) => ({
      itemID: entry.itemID,
      selected: entry._internalReader?._readAloudManager?.selectedVoiceID ?? null,
      active: !!entry._internalReader?._readAloudManager?.active,
      paused: !!entry._internalReader?._readAloudManager?.paused,
      popupOpen: !!entry._internalReader?._state?.readAloudState?.popupOpen,
    }));
    if (readerStatesBefore.some((entry) => entry.active)) throw new Error('pre-existing reader session is active; stop before changing shared memory');
    out.readerBaseline = { count: readerIDsBefore.length, active: 0 };
    snapshots = Object.fromEntries(prefNames.map((name) => [name, snap(name)]));
    nativeBefore = snap('native');
    positionRowsBefore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position()).database?.rows ?? null;
    if (!Number.isInteger(positionRowsBefore)) throw new Error('position row baseline unavailable');
    host = Zotero.getMainWindow();
    hostBefore = { state: host.windowState, x: host.screenX, y: host.screenY, width: host.outerWidth, height: host.outerHeight, tabID: host.Zotero_Tabs?.selectedID ?? null };

    touched = true;
    p.setBoolPref(P + 'readAloud.skipPdfFootnoteMarkers', false);
    p.setBoolPref(P + 'readAloud.skipPdfFootnotes', true);
    p.setIntPref(P + 'readAloud.volume', 0);
    p.setBoolPref(P + 'system.enabled', true);
    p.setBoolPref(P + 'cacheAudio', false);
    p.setBoolPref(P + 'readAloud.prefetchCustom', true);
    p.setIntPref(P + 'readAloud.prefetchSentences', 1);
    p.setIntPref(P + 'readAloud.prefetchRequests', 1);

    // Enumerate only the local System backend. This does not synthesize; the
    // selected voice is stored before the Player can open or start a session.
    const system = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
    const voices = system.voices || [];
    const voice = voices.find((entry) => /^en-US$/i.test(String(entry.lang)))
      || voices.find((entry) => /^en(?:-|$)/i.test(String(entry.lang)));
    if (!voice?.id || !voice.lang) throw new Error('no listed local System English voice; item is not testable on this instance');
    const voiceID = 'system::' + voice.id;
    p.setStringPref(P + 'readAloud.memory', JSON.stringify({ voice: { id: voiceID, lang: voice.lang } }));
    p.setStringPref(P + 'readAloud.defaultVoice', JSON.stringify({ id: voiceID, lang: voice.lang }));
    out.freeVoice = { id: voiceID, language: voice.lang };

    const imported = await Zotero.Attachments.importFromFile({
      file: params.trailingPdfPath,
      libraryID: Zotero.Libraries.userLibraryID,
      title: params.fixtureTitle || 'ZTTS 277 trailing PDF ' + Date.now(),
    });
    item = typeof imported === 'number' ? Zotero.Items.get(imported) : imported;
    if (!item?.id || !item.key) throw new Error('trailing PDF import returned no item identity');
    itemID = item.id;
    documentVoiceName = 'documentVoices.user/' + item.key;
    documentVoiceBefore = snap(documentVoiceName);
    if (documentVoiceBefore.hasUserValue) throw new Error('fresh trailing fixture already has a Document voice record');
    out.fixture = { title: String(item.getField('title')), key: item.key };
    host.restore();
    const opened = Zotero.Reader.open(itemID);
    if (opened?.then) await opened;
    const ready = await waitFor(() => {
      reader = readerFor();
      return reader?._internalReader?._readAloudManager && reader?._iframeWindow ? reader : null;
    }, 24000, 250);
    if (!ready) throw new Error('trailing fixture reader did not initialize');
    reader = ready;
    if (reader.tabID) host.Zotero_Tabs.select(reader.tabID);
    const ir = reader._internalReader;
    const manager = ir._readAloudManager;
    const requestLog = [];
    iface = ir._readAloudRemoteInterface;
    if (!iface?.getAudio) throw new Error('reader audio interface missing');
    originalGetAudio = iface.getAudio;
    iface.getAudio = Components.utils.exportFunction(function (segment, selectedVoice, options) {
      try { requestLog.push(String(segment?.text ?? '').trim().slice(0, 160)); } catch {}
      return originalGetAudio.call(iface, segment, selectedVoice, options);
    }, iface);

    host.restore();
    ir.toggleReadAloudPopup(true);
    const activated = await waitFor(() => manager.active && manager.selectedVoiceID === voiceID, 12000, 100);
    if (!activated) {
      const voiceStatus = JSON.parse(await Zotero.ZoteroTTS.diagnostics.voiceSwitch(undefined, (Zotero.Reader._readers || []).indexOf(reader)));
      const liveStatus = JSON.parse(await Zotero.ZoteroTTS.diagnostics.liveVoiceList());
      const voices = wu(manager._allVoices || []);
      let systemIDs = [];
      for (let i = 0; i < voices.length; i++) {
        const id = String(wu(voices[i])?.id ?? '');
        if (id.startsWith('system::')) systemIDs.push(id);
      }
      out.activation = { active: !!manager.active, paused: !!manager.paused,
        selected: manager.selectedVoiceID ?? null, internalVoice: manager._voice?.id ?? null,
        expected: voiceID, systemVoiceCount: systemIDs.length,
        expectedListed: systemIDs.includes(voiceID), player: voiceStatus.readers?.[(Zotero.Reader._readers || []).indexOf(reader)]?.player ?? null,
        draft: voiceStatus.readers?.[(Zotero.Reader._readers || []).indexOf(reader)]?.handoff?.draft ?? null,
        liveList: liveStatus[(Zotero.Reader._readers || []).indexOf(reader)] ?? null };
      throw new Error('muted fixture Player did not activate on the selected free System voice');
    }
    if (!manager.paused) ir.toggleReadAloudPaused();
    const paused = await waitFor(() => manager.paused, 5000, 100);
    if (!paused) throw new Error('fixture Player did not pause after its safe initial activation');
    const allVoices = wu(manager._allVoices || []);
    let listed = false;
    for (let i = 0; i < allVoices.length; i++) if (String(wu(allVoices[i])?.id ?? '') === voiceID) listed = true;
    if (!listed) throw new Error('selected free System voice is missing from the opened Player catalog');
    const sourceStartedAt = Date.now();
    const source = await waitFor(() => {
      const current = wu(ir._readAloudSegments?.segments || []);
      return current.length ? current : null;
    }, 24000, 200) || [];
    out.sourceReadyMs = Date.now() - sourceStartedAt;
    if (!source.length) throw new Error('fixture PDF did not publish source Segments within 24 s');
    let firstIndex = -1, lastIndex = -1, noteIndexes = [];
    for (let i = 0; i < source.length; i++) {
      const segment = wu(source[i]);
      const text = String(segment?.text ?? '').trim();
      if (text.includes('First body sentence.')) firstIndex = i;
      if (text.includes('Last body sentence.')) lastIndex = i;
      if (text.includes('Supporting note at the bottom.')) noteIndexes.push(i);
    }
    out.source = { count: source.length, firstBodyIndex: firstIndex, lastBodyIndex: lastIndex, taggedNoteIndexes: noteIndexes };
    if (firstIndex < 0 || lastIndex < 0) throw new Error('the two body sentences were not found in the source Segments');
    const sourceTextAt = (index) => {
      if (!Number.isInteger(index) || index < 0 || index >= source.length) return null;
      return String(wu(source[index])?.text ?? '').trim();
    };
    // Materialize the tested page, then let the background scanner finish all
    // pages before asserting that its trailing Note is omitted.
    wu(manager).repositionTo(firstIndex);
    if (!manager.paused) ir.toggleReadAloudPaused();
    const prepPaused = await waitFor(() => manager.paused, 5000, 50);
    if (!prepPaused) throw new Error('fixture did not pause at the first body sentence before the page scan');
    const footnotesReady = await waitFor(async () => {
      const entry = await engineEntry();
      const info = entry?.session?.pdfFootnotes;
      return info && info.checked >= 3 && info.pending === 0 && info.failed === 0 && info.omitted >= 1 ? info : null;
    }, 20000, 100);
    if (!footnotesReady) throw new Error('PDF footnote scan did not confirm the tagged trailing Note on all three pages');
    out.pdfFootnotes = footnotesReady;
    out.initialRequests = [...requestLog];

    // Confirm the real PDF.js cross-page footnote destination and the Note
    // structure tag; do not infer an anchor from the Player's display text.
    const view = wu(ir._primaryView);
    const viewerWindow = wu(view?._iframeWindow);
    const pdf = wu(viewerWindow?.PDFViewerApplication?.pdfDocument);
    if (!pdf || pdf.numPages !== 3) throw new Error('PDF.js document identity/page count unavailable');
    const anchors = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = wu(await pdf.getPage(pageNumber));
      const annotations = wu(await page.getAnnotations());
      for (let i = 0; i < annotations.length; i++) {
        const annotation = wu(annotations[i]);
        if (annotation?.subtype !== 'Link' || !annotation.dest) continue;
        let targetPage = null;
        try {
          const dest = typeof annotation.dest === 'string'
            ? wu(await pdf.getDestination(annotation.dest)) : wu(annotation.dest);
          const ref = dest?.[0];
          const index = Number.isInteger(ref) ? ref : await pdf.getPageIndex(ref);
          if (Number.isInteger(index) && index >= 0 && index < pdf.numPages) targetPage = index + 1;
        } catch {}
        let targetTextHasNote = false;
        if (targetPage !== null && annotation.dest === 'Hfootnote.7') {
          try {
            const target = wu(await pdf.getPage(targetPage));
            const options = Components.utils.cloneInto({ includeMarkedContent: true }, pdf);
            const content = wu(await target.getTextContent(options));
            const items = wu(content.items || []);
            let text = '';
            for (let j = 0; j < items.length; j++) text += String(wu(items[j])?.str ?? '');
            targetTextHasNote = text.includes('Supporting information for the later claim.');
          } catch {}
        }
        anchors.push({ sourcePage: pageNumber, destination: typeof annotation.dest === 'string' ? annotation.dest : 'direct', targetPage, targetTextHasNote });
      }
    }
    const notePage = wu(await pdf.getPage(3));
    const noteTree = wu(await notePage.getStructTree());
    const noteRoles = [];
    const collectRoles = (node) => {
      if (!node) return;
      if (node.role === 'Note') noteRoles.push('Note');
      const children = node.children;
      for (let i = 0; i < (children?.length ?? 0); i++) collectRoles(children[i]);
    };
    collectRoles(noteTree);
    out.anchor = {
      pdfPages: pdf.numPages,
      links: anchors,
      validNamedFootnote: anchors.some((entry) => entry.sourcePage === 2 && entry.destination === 'Hfootnote.7' && entry.targetPage === 1 && entry.targetTextHasNote),
      taggedNoteOnFinalPage: noteRoles.length > 0,
      finalPageNoteRoles: noteRoles.length,
    };
    const bodyOmissions = [firstIndex, lastIndex].map((index) => {
      const segment = wu(source[index]);
      const marks = wu(segment?.openReaderFootnotes || {});
      const noteMarks = marks.notes?.length ?? 0;
      const markerMarks = marks.markers?.length ?? 0;
      return { index, text: sourceTextAt(index), noteMarks, markerMarks };
    });
    const omittedSourceIndexes = [];
    for (let i = 0; i < source.length; i++) {
      const segment = wu(source[i]);
      const marks = wu(segment?.openReaderFootnotes || {});
      const noteMarks = marks.notes?.length ?? 0;
      if (noteMarks > 0 && noteMarks >= String(segment?.text ?? '').length) omittedSourceIndexes.push(i);
    }
    out.bodySegments = { rows: bodyOmissions, omittedSourceIndexes,
      noBodyOmission: bodyOmissions.every((entry) => entry.noteMarks === 0 && entry.markerMarks === 0),
      taggedNoteSourceText: noteIndexes.map((index) => ({ index, text: sourceTextAt(index) })) };

    const jump = async (paused) => {
      wu(manager).repositionTo(firstIndex);
      const first = await waitFor(() => {
        const text = activeText(manager);
        return text.includes('First body sentence.') ? { text, active: !!manager.active, paused: !!manager.paused } : null;
      }, 5000, 20);
      if (!first) return { before: null, after: null, requests: [] };
      if (paused && !manager.paused) ir.toggleReadAloudPaused();
      if (!paused && manager.paused) ir.toggleReadAloudPaused();
      const before = await engineEntry();
      const beforeActive = !!manager.active, beforePaused = !!manager.paused;
      const start = requestLog.length;
      wu(manager).skipAhead('paragraph', false);
      const last = await waitFor(() => {
        const text = activeText(manager);
        return text.includes('Last body sentence.') ? { text, active: !!manager.active, paused: !!manager.paused } : null;
      }, 5000, 20);
      const after = await engineEntry();
      return {
        before: { position: before?.session?.position ?? null, currentIndex: before?.session?.currentIndex ?? null,
          active: beforeActive, paused: beforePaused, playing: before?.session?.playing ?? null, text: first.text },
        after: { position: after?.session?.position ?? null, currentIndex: after?.session?.currentIndex ?? null,
          active: last?.active ?? manager.active, paused: last?.paused ?? manager.paused,
          playing: after?.session?.playing ?? null, text: last?.text ?? activeText(manager) },
        sourceResolution: {
          before: { position: before?.session?.position ?? null, text: sourceTextAt(before?.session?.position) },
          after: { position: after?.session?.position ?? null, text: sourceTextAt(after?.session?.position) },
        },
        requests: requestLog.slice(start),
      };
    };

    requestLog.length = 0;
    out.playing = await jump(false);
    requestLog.length = 0;
    out.paused = await jump(true);
    const noteRequested = [...(out.initialRequests || []), ...(out.playing.requests || []), ...(out.paused.requests || [])]
      .some((text) => /Supporting note at the bottom/i.test(text));
    out.noteRequested = noteRequested;
    const playingOK = out.playing.before?.text === 'First body sentence.'
      && out.playing.after?.text === 'Last body sentence.'
      && out.playing.before?.position === firstIndex && out.playing.after?.position === lastIndex
      && out.playing.sourceResolution?.before?.text === 'First body sentence.'
      && out.playing.sourceResolution?.after?.text === 'Last body sentence.'
      && out.playing.before?.active === true && out.playing.before?.paused === false
      && out.playing.after?.active === true && out.playing.after?.paused === false;
    const pausedOK = out.paused.before?.text === 'First body sentence.'
      && out.paused.after?.text === 'Last body sentence.'
      && out.paused.before?.position === firstIndex && out.paused.after?.position === lastIndex
      && out.paused.sourceResolution?.before?.text === 'First body sentence.'
      && out.paused.sourceResolution?.after?.text === 'Last body sentence.'
      && out.paused.before?.active === true && out.paused.before?.paused === true
      && out.paused.after?.active === true && out.paused.after?.paused === true;
    out.status = playingOK && pausedOK && !noteRequested
      && out.pdfFootnotes.omitted >= 1 && noteIndexes.some((index) => index > lastIndex)
      && out.anchor.validNamedFootnote && out.anchor.taggedNoteOnFinalPage
      && out.bodySegments.noBodyOmission && out.bodySegments.omittedSourceIndexes.every((index) => ![firstIndex, lastIndex].includes(index))
      ? 'PASS' : 'FAIL';
  } catch (error) {
    out.error = String(error?.message ?? error).replaceAll(params.trailingPdfPath || '\u0000', '<trailing PDF>');
  } finally {
    try { if (iface && originalGetAudio) iface.getAudio = originalGetAudio; } catch (error) { out.restoreInterfaceError = String(error); }
    try {
      const current = readerFor();
      if (current?._internalReader?._state?.readAloudState?.popupOpen) current._internalReader.toggleReadAloudPopup(false);
    } catch (error) { out.closePlayerError = String(error); }
    const closed = Date.now() + 7000;
    while (itemID && (Zotero.Reader._readers || []).some((entry) => entry.itemID === itemID) && Date.now() < closed) {
      try { const current = readerFor(); if (current?.tabID) Zotero_Tabs.close(current.tabID); } catch {}
      await sleep(150);
    }
    try { if (itemID && Zotero.Items.get(itemID)) await Zotero.Items.get(itemID).eraseTx(); } catch (error) { out.eraseError = String(error); }
    if (touched && snapshots) {
      // Close the fixture before restoring its persisted voice memory. Restore
      // the voice map before memory; memory is deliberately the last pref write.
      for (const name of prefNames.filter((name) => name !== 'readAloud.memory' && name !== 'documentVoiceChanged')) {
        try { write(P + name, snapshots[name]); } catch (error) { (out.restoreErrors ||= []).push(name + ': ' + String(error)); }
      }
      try { if (documentVoiceName && documentVoiceBefore) write(P + documentVoiceName, documentVoiceBefore); } catch (error) { (out.restoreErrors ||= []).push('fixture document voice: ' + String(error)); }
      try { write(P + 'documentVoiceChanged', snapshots.documentVoiceChanged); } catch (error) { (out.restoreErrors ||= []).push('documentVoiceChanged: ' + String(error)); }
      try { write(nativeKey, nativeBefore); } catch (error) { (out.restoreErrors ||= []).push('reader.readAloudVoices: ' + String(error)); }
      try { write(P + 'readAloud.memory', snapshots['readAloud.memory']); } catch (error) { (out.restoreErrors ||= []).push('readAloud.memory: ' + String(error)); }
    }
    try { if (hostBefore?.tabID) host.Zotero_Tabs.select(hostBefore.tabID); } catch {}
    try {
      if (hostBefore && host.windowState !== 2) {
        host.restore();
        host.moveTo(hostBefore.x, hostBefore.y);
        host.resizeTo(hostBefore.width, hostBefore.height);
        if (hostBefore.state === 3) host.maximize();
      }
      host.minimize();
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
      const rows = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position()).database?.rows ?? null;
      const pos = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
      out.cleanup = {
        fixtureGone: !itemID || !Zotero.Items.get(itemID),
        readerGone: !itemID || !(Zotero.Reader._readers || []).some((entry) => entry.itemID === itemID),
        preparedReadersPreserved: (() => {
          const now = Zotero.Reader._readers || [];
          return now.length === readerIDsBefore.length && readerStatesBefore.every((before) => {
            const entry = now.find((candidate) => candidate.itemID === before.itemID);
            const manager = entry?._internalReader?._readAloudManager;
            return !!entry && (manager?.selectedVoiceID ?? null) === before.selected
              && !!manager?.active === before.active && !!manager?.paused === before.paused
              && !!entry._internalReader?._state?.readAloudState?.popupOpen === before.popupOpen;
          });
        })(),
        positionRows: rows,
        positionRowsRestored: rows === positionRowsBefore,
        webdavFolderOff: pos.folder === false,
        voiceListIdle,
        minimized: host?.windowState === 2,
        prefsRestored: !!snapshots && prefNames.every((name) => samePref(readCurrent(P + name), snapshots[name]))
          && samePref(readCurrent(nativeKey), nativeBefore)
          && !!documentVoiceBefore && samePref(readCurrent(P + documentVoiceName), documentVoiceBefore),
      };
    } catch (error) { out.cleanupError = String(error?.message ?? error); }
  }
  if (!out.cleanup || Object.values(out.cleanup).some((value) => value === false) || out.restoreErrors?.length || out.restoreInterfaceError) out.status = 'FAIL';
  return JSON.stringify(out, null, 1);
})()
