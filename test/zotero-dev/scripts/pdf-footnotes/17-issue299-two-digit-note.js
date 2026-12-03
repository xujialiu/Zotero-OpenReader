// Issue #299: the page-3 named link lands on the first digit of the raised
// page-2 label. Compare the same note with skipping off/on after inspecting
// both pages. Audio is served only by the loopback Kokoro fixture.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const S = run?.state?.sixFix;
  const params = run?.params ?? {};
  if (!S?.baseline) throw new Error('six-fix baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const pdfPath = params.pdfPath;
  const voiceID = 'local::af_bella';
  const noteText = 'Supporting information for the later claim.';
  const host = Zotero.getMainWindow();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const waive = value => value && (typeof value === 'object' || typeof value === 'function') ? Components.utils.waiveXrays(value) : value;
  const setBool = (key, value) => Services.prefs.setBoolPref(P + key, value);
  const out = { ok: false, fixturePath: 'root/fixtures/pdf-two-digit-note.pdf', stage: 'start', pages: null, skipOn: null, skipOff: null };
  const imported = [];

  const findReader = itemID => (Zotero.Reader?._readers ?? []).find(reader => reader.itemID === itemID) ?? null;
  async function openItem(title) {
    const item = await Zotero.Attachments.importFromFile({ file: pdfPath, libraryID: Zotero.Libraries.userLibraryID, title });
    const itemID = typeof item === 'number' ? item : item.id;
    imported.push(itemID);
    S.items.push(itemID);
    if (host.windowState === 2) host.restore();
    host.focus();
    await Zotero.Reader.open(itemID);
    let reader = null;
    const deadline = Date.now() + 24000;
    while (Date.now() < deadline) {
      reader = findReader(itemID);
      if (reader?._internalReader?._readAloudManager && reader?._iframeWindow) break;
      await sleep(250);
    }
    if (!reader?._internalReader?._readAloudManager) throw new Error('PDF fixture reader did not become ready');
    if (reader.tabID) host.Zotero_Tabs?.select?.(reader.tabID);
    return { itemID, reader };
  }

  async function inspectPages(reader) {
    const ir = reader._internalReader;
    let view = null, viewerWindow = null, app = null, pdf = null;
    const loadDeadline = Date.now() + 20000;
    while (Date.now() < loadDeadline) {
      view = waive(ir._primaryView);
      viewerWindow = waive(view?._iframeWindow);
      app = waive(viewerWindow?.PDFViewerApplication);
      pdf = waive(app?.pdfDocument);
      if (pdf?.numPages >= 3) break;
      await sleep(100);
    }
    if (!pdf || pdf.numPages < 3) throw new Error('PDF.js document did not become ready with at least three pages');
    const page2 = waive(await pdf.getPage(2));
    const page3 = waive(await pdf.getPage(3));
    const annotations = waive(await page3.getAnnotations());
    const links = [];
    for (let i = 0; i < (annotations?.length ?? 0); i++) {
      const annotation = waive(annotations[i]);
      if (annotation?.subtype !== 'Link' || !annotation.dest) continue;
      let targetPage = null;
      try {
        const destination = typeof annotation.dest === 'string' ? waive(await pdf.getDestination(annotation.dest)) : waive(annotation.dest);
        const ref = destination?.[0];
        const pageIndex = Number.isInteger(ref) ? ref : await pdf.getPageIndex(ref);
        if (Number.isInteger(pageIndex) && pageIndex >= 0 && pageIndex < pdf.numPages) targetPage = pageIndex + 1;
      } catch {}
      links.push({ destination: typeof annotation.dest === 'string' ? annotation.dest : 'direct', targetPage });
    }
    const content = waive(await page2.getTextContent());
    const items = content.items ?? [];
    const strings = [];
    const labelItems = [];
    for (let i = 0; i < items.length; i++) {
      const item = waive(items[i]);
      const text = String(item?.str ?? '');
      strings.push(text);
      if (text.trim() === '12') labelItems.push({ text: text.trim(), y: item.transform?.[5] ?? null, height: item.height ?? null });
    }
    const page2Text = strings.join(' ');
    const evidence = {
      pdfPages: pdf.numPages,
      inspectedPages: [2, 3],
      page3NamedLinkToPage2: links.some(link => link.destination === 'Hfootnote.12' && link.targetPage === 2),
      page3Links: links,
      page2TextHasLabel12: page2Text.includes('12'),
      page2LabelItems: labelItems,
      page2TextHasNote: page2Text.includes(noteText),
    };
    return { pdf, evidence };
  }

  async function startSession(reader) {
    const ir = reader._internalReader;
    const manager = waive(ir._readAloudManager);
    await ir.toggleReadAloudPopup(true);
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline && (!manager.active || manager.selectedVoiceID !== voiceID)) await sleep(100);
    if (!manager.active || manager.selectedVoiceID !== voiceID) throw new Error('fixture did not activate the listed free Kokoro voice');
    if (!manager.paused) ir.toggleReadAloudPaused();
    const pauseDeadline = Date.now() + 5000;
    while (Date.now() < pauseDeadline && !manager.paused) await sleep(100);
    if (!manager.paused) throw new Error('fixture reading did not pause after activation');
    const segments = waive(ir._readAloudSegments?.segments ?? []);
    let note = null, noteIndex = -1;
    for (let i = 0; i < (segments?.length ?? 0); i++) {
      const segment = waive(segments[i]);
      if (String(segment?.text ?? '').includes(noteText)) { note = segment; noteIndex = i; break; }
    }
    if (!note) throw new Error('two-digit footnote Segment was not found');
    const iface = ir._readAloudRemoteInterface;
    if (!iface?.getAudio) throw new Error('reader audio interface missing');
    return { ir, manager, note, noteIndex, iface };
  }

  async function scanState(itemID, pages) {
    const deadline = Date.now() + 20000;
    let entry = null;
    while (Date.now() < deadline) {
      const engine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
      entry = (engine.readers ?? []).find(reader => reader.itemID === itemID) ?? null;
      const info = entry?.session?.pdfFootnotes ?? null;
      if (info && info.checked >= pages && info.pending === 0) return info;
      await sleep(150);
    }
    return entry?.session?.pdfFootnotes ?? null;
  }

  async function requestAudio(pass, voice) {
    return await pass.iface.getAudio(pass.note, voice, { held: false });
  }

  async function closePass(itemID, reader) {
    try {
      if (reader?._internalReader?._readAloudManager?.active || reader?._internalReader?._state?.readAloudState?.popupOpen) {
        reader._internalReader.toggleReadAloudPopup(false);
      }
    } catch {}
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const end = Date.now() + 6000;
    while (Date.now() < end && findReader(itemID)) await sleep(100);
  }

  try {
    if (!/^\/private\/var\/folders\//.test(String(pdfPath)) || !String(pdfPath).endsWith('/fixtures/pdf-two-digit-note.pdf')) {
      throw new Error('the assigned two-digit PDF fixture path was not supplied');
    }
    if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('plugin volume is not muted');
    if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
        || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) throw new Error('paid voice tiers are enabled');
    setBool('readAloud.skipPdfFootnoteMarkers', false);

    // On pass: inspect page 2 and page 3 first, then enable note skipping.
    const onItem = await openItem('Six-fix #299 PDF skip on');
    out.stage = 'inspect-pages-before-on';
    const pageEvidenceOn = await inspectPages(onItem.reader);
    out.pages = pageEvidenceOn.evidence;
    if (!pageEvidenceOn.evidence.page3NamedLinkToPage2 || !pageEvidenceOn.evidence.page2TextHasLabel12
        || !pageEvidenceOn.evidence.page2TextHasNote) throw new Error('the assigned PDF link/label/note evidence was not present');
    setBool('readAloud.skipPdfFootnotes', true);
    out.stage = 'open-on-session';
    const on = await startSession(onItem.reader);
    out.stage = 'wait-on-page-scan';
    const footnoteState = await scanState(onItem.itemID, pageEvidenceOn.pdf.numPages);
    const onMarks = waive(on.note.openReaderFootnotes ?? {});
    const marks = waive(onMarks.notes ?? []);
    const sourceText = String(on.note.text ?? '').trim();
    const nonWhitespace = sourceText.replace(/\s/g, '').length;
    out.stage = 'request-note-with-skip-on';
    const audioOn = await requestAudio(on, { id: voiceID, locale: 'en-US' });
    out.skipOn = {
      sourceText,
      noteIndex: on.noteIndex,
      noteMarks: marks?.length ?? 0,
      nonWhitespaceCodeUnits: nonWhitespace,
      pdfFootnotes: footnoteState,
      speechText: audioOn.speechText ?? null,
      audioBytes: audioOn.audio?.size ?? null,
    };
    out.skipOn.pass = footnoteState?.checked >= pageEvidenceOn.pdf.numPages && footnoteState?.pending === 0
      && footnoteState?.failed === 0 && footnoteState?.omitted >= 1
      && out.skipOn.noteMarks >= nonWhitespace && out.skipOn.speechText === '';
    await closePass(onItem.itemID, onItem.reader);
    const onItemRecord = Zotero.Items.get(onItem.itemID);
    if (onItemRecord?.eraseTx) await onItemRecord.eraseTx();
    S.items = (S.items ?? []).filter(id => id !== onItem.itemID);

    if (out.skipOn.pass) {
      // Off pass uses a fresh reader after the pages were inspected above.
      setBool('readAloud.skipPdfFootnotes', false);
      const offItem = await openItem('Six-fix #299 PDF skip off');
      out.stage = 'inspect-off-pages';
      const pageEvidenceOff = await inspectPages(offItem.reader);
      out.pages.offPass = pageEvidenceOff.evidence;
      out.stage = 'open-off-session';
      const off = await startSession(offItem.reader);
      out.stage = 'request-note-with-skip-off';
      const audioOff = await requestAudio(off, { id: voiceID, locale: 'en-US' });
      out.skipOff = {
        sourceText: String(off.note.text ?? '').trim(),
        noteIndex: off.noteIndex,
        speechText: audioOff.speechText ?? null,
        audioBytes: audioOff.audio?.size ?? null,
      };
      out.skipOff.pass = pageEvidenceOff.evidence.page3NamedLinkToPage2
        && pageEvidenceOff.evidence.page2TextHasLabel12
        && String(out.skipOff.speechText ?? '').includes(noteText)
        && (out.skipOff.audioBytes ?? 0) > 0;
      await closePass(offItem.itemID, offItem.reader);
      const offItemRecord = Zotero.Items.get(offItem.itemID);
      if (offItemRecord?.eraseTx) await offItemRecord.eraseTx();
      S.items = (S.items ?? []).filter(id => id !== offItem.itemID);
    } else {
      out.skipOff = { pass: false, notRun: 'stopped after the on-pass failure' };
    }
    out.ok = !!out.skipOn?.pass && !!out.skipOff?.pass;
  } catch (error) {
    out.error = String(error?.message ?? error).replaceAll(String(pdfPath ?? '\u0000'), '<assigned PDF fixture>');
    out.errorStack = String(error?.stack ?? '').split('\n').slice(0, 6).join('\n');
    out.ok = false;
  } finally {
    for (const key of ['readAloud.skipPdfFootnoteMarkers', 'readAloud.skipPdfFootnotes']) {
      try {
        const saved = S.baseline.prefs[key];
        const name = P + key;
        if (!saved.userValue) {
          if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
        } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
        else if (saved.type === 64) Services.prefs.setIntPref(name, saved.value);
        else if (saved.type === 128) Services.prefs.setBoolPref(name, saved.value);
      } catch { (out.restoreErrors ??= []).push(key); }
    }
    for (const itemID of imported) {
      try {
        const reader = findReader(itemID);
        if (reader) await closePass(itemID, reader);
        const item = Zotero.Items.get(itemID);
        if (item?.eraseTx) await item.eraseTx();
      } catch { (out.restoreErrors ??= []).push('item-' + itemID); }
      S.items = (S.items ?? []).filter(id => id !== itemID);
    }
  }
  return JSON.stringify(out);
})()
