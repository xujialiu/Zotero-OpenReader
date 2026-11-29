// The positive reading-guard path for both PDF footnote rows: start a real
// reading session with a local System voice, pause it (active && paused,
// sourceCount > 0), then click each PDF footnote checkbox in the Reading
// settings. Cancel keeps active/paused and leaves the pref false. Close
// and continue closes the named Player and commits the pref to true.
// Restores the pref state between the two rows.
//
// Settings pane recipe (utilities_internal.js:1852-1892): openPreferences
// takes the PANE ID ('zotero-tts-pane'), NOT the plugin ID, and returns
// the preferences WINDOW synchronously. Store the returned window inside
// the JS directly; never await or return it from an async function.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const out = { rows: {} };
  const memKey = 'extensions.zotero.zotero-tts.readAloud.memory';
  const readSession = async () => {
    const eng = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    const r = (eng?.readers || []).find((x) => x.itemID === S.fixtureItemID) ?? null;
    return { session: r?.session ?? null, audioState: r?.audio?.state ?? null };
  };
  const prefKeys = { markers: 'zotero-tts.readAloud.skipPdfFootnoteMarkers', notes: 'zotero-tts.readAloud.skipPdfFootnotes' };
  const openPaneSync = () => {
    const win = Zotero.Utilities.Internal.openPreferences('zotero-tts-pane');
    if (!win) throw new Error('openPreferences returned no window');
    return win;
  };
  const waitForBox = async (win, id, timeout = 10000) => {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
      const box = win.document.getElementById(id);
      if (box && box.querySelector('.checkbox-label')?.textContent) return box;
      await new Promise((r) => setTimeout(r, 120));
    }
    return null;
  };
  const closePane = async (win) => {
    if (!win) return;
    try { win.close(); } catch (e) {}
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && Services.wm.getMostRecentWindow('zotero:pref')) await new Promise((r) => setTimeout(r, 100));
  };
  const closePlayer = async (ir, m) => {
    try { ir.toggleReadAloudPopup(false); } catch (e) {}
    const deadline = Date.now() + 5000;
    while (Date.now() < deadline && m.active) await new Promise((r) => setTimeout(r, 200));
    return !m.active;
  };
  const memBefore = { value: Services.prefs.getStringPref(memKey, null), user: Services.prefs.prefHasUserValue(memKey) };
  const markersBefore = { value: Zotero.Prefs.get(prefKeys.markers), user: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.' + prefKeys.markers) };
  const notesBefore = { value: Zotero.Prefs.get(prefKeys.notes), user: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.' + prefKeys.notes) };
  const cacheBefore = { value: Zotero.Prefs.get('zotero-tts.cacheAudio'), user: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.cacheAudio') };
  const autoplayBefore = { value: Services.prefs.getIntPref('media.autoplay.default', null), user: Services.prefs.prefHasUserValue('media.autoplay.default') };
  const restoreState = () => {
    if (memBefore.user) Services.prefs.setStringPref(memKey, memBefore.value); else Services.prefs.clearUserPref(memKey);
    for (const [key, snap] of [['markers', markersBefore], ['notes', notesBefore]]) {
      const full = 'extensions.zotero.zotero-tts.' + prefKeys[key];
      if (snap.user) Services.prefs.setBoolPref(full, snap.value); else Services.prefs.clearUserPref(full);
    }
    const cacheFull = 'extensions.zotero.zotero-tts.cacheAudio';
    if (cacheBefore.user) Services.prefs.setBoolPref(cacheFull, cacheBefore.value); else Services.prefs.clearUserPref(cacheFull);
    if (autoplayBefore.user) Services.prefs.setIntPref('media.autoplay.default', autoplayBefore.value); else Services.prefs.clearUserPref('media.autoplay.default');
  };
  const cleanupItems = [];
  Services.prefs.setIntPref('media.autoplay.default', 0);
  Zotero.Prefs.set('zotero-tts.cacheAudio', false);
  try {
    // Import and open the tracked fixture.
    const fixturePath = PathUtils.join(Zotero.ZoteroTTSRun.params.fixturesDir, 'pdf-footnotes', 'pdf-footnotes.pdf');
    const imported = await Zotero.Attachments.importFromFile({ file: fixturePath, libraryID: Zotero.Libraries.userLibraryID, title: 'ZTTS 268 PDF footnotes' });
    const fixtureItem = typeof imported === 'number' ? Zotero.Items.get(imported) : imported;
    cleanupItems.push(fixtureItem);
    S.fixtureItemID = fixtureItem.id;
    out.fixtureItemID = fixtureItem.id;
    await Zotero.Reader.open(fixtureItem.id);
    const openDeadline = Date.now() + 24000;
    let reader = null;
    while (!reader && Date.now() < openDeadline) {
      await new Promise((r) => setTimeout(r, 700));
      reader = (Zotero.Reader._readers || []).find((r) => r.itemID === fixtureItem.id);
      if (reader && !(reader._internalReader && reader._internalReader._readAloudManager)) reader = null;
    }
    if (!reader) throw new Error('fixture reader did not open');
    const ir = reader._internalReader;
    const m = Components.utils.waiveXrays(ir._readAloudManager);
    const doc = reader._iframeWindow.document;
    const win = reader._iframeWindow;
    try { Zotero.getMainWindow().restore(); } catch {}
    // Start the session with a local System voice.
    doc.getElementById('ztts-player-toggle').click();
    const voicesDeadline = Date.now() + 15000;
    while (Date.now() < voicesDeadline && (m._allVoices?.length ?? 0) === 0) await new Promise((r) => setTimeout(r, 200));
    const arr = Components.utils.waiveXrays(m._allVoices || []);
    let wanted = null;
    for (let i = 0; i < (arr?.length || 0); i++) {
      const v = Components.utils.waiveXrays(arr[i]);
      const id = String(v?.id ?? '');
      if (id.startsWith('system::') && String(v?.language ?? '').startsWith('en-US')) { wanted = id; break; }
    }
    if (!wanted) throw new Error('no en-US System voice');
    await m.selectTier('local');
    await m.selectVoice(wanted);
    out.voicePicked = wanted;
    Services.prefs.setStringPref(memKey, JSON.stringify({ voice: { id: wanted, lang: 'en-US' } }));
    ir.startReadAloudAtPosition(0);
    const warmDeadline = Date.now() + 12000;
    while (Date.now() < warmDeadline && !(m.active && m.paused === false)) await new Promise((r) => setTimeout(r, 200));
    out.warmActive = !!m.active && m.paused === false;
    if (!out.warmActive) throw new Error('warm session did not activate');
    // Pause and wait for active && paused with segments.
    ir.toggleReadAloudPaused();
    const pauseDeadline = Date.now() + 8000;
    while (Date.now() < pauseDeadline && !(m.active && m.paused === true)) await new Promise((r) => setTimeout(r, 200));
    out.guardReady = { active: !!m.active, paused: !!m.paused };
    const segDeadline = Date.now() + 20000;
    let segments = [];
    while (Date.now() < segDeadline) {
      segments = Components.utils.waiveXrays(Components.utils.waiveXrays(ir._readAloudSegments)?.segments || []);
      if (segments.length > 0) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    out.sourceCount = segments.length;
    out.session = await readSession();
    if (!(out.guardReady.active && out.guardReady.paused) || out.sourceCount < 1) throw new Error('guard precondition not met: need active+paused and segments');
    // The guard needs the settings pane open while the session is paused.
    // Exercise each of the two rows from false, restoring between.
    const rows = [
      { key: 'markers', id: 'ztts-skip-pdf-footnote-markers' },
      { key: 'notes', id: 'ztts-skip-pdf-footnotes' },
    ];
    for (const row of rows) {
      const R = { row: row.key, checkboxId: row.id };
      // Reopen and pause the Player for this row.
      if (!m.active) {
        doc.getElementById('ztts-player-toggle').click();
        const reopenDeadline = Date.now() + 12000;
        while (Date.now() < reopenDeadline && !(m.active && m.paused === false)) await new Promise((r) => setTimeout(r, 200));
        ir.toggleReadAloudPaused();
        const pDeadline = Date.now() + 8000;
        while (Date.now() < pDeadline && !(m.active && m.paused === true)) await new Promise((r) => setTimeout(r, 200));
      }
      R.sessionAtStart = { active: !!m.active, paused: !!m.paused, sourceCount: out.sourceCount };
      const paneWin = openPaneSync();
      R.paneOpened = !!paneWin;
      const box = await waitForBox(paneWin, row.id, 12000);
      R.boxFound = !!box;
      R.boxLabel = box?.querySelector('.checkbox-label')?.textContent ?? null;
      if (!box) { await closePane(paneWin); out.rows[row.key] = R; continue; }
      R.boxCheckedBefore = box.checked;
      // Click -> guard dialog naming the affected tab.
      box.click();
      await new Promise((r) => setTimeout(r, 600));
      const dialog = paneWin.document.querySelector('#ztts-notice') || paneWin.document.querySelector('dialog[open]');
      R.dialogFound = !!dialog;
      R.dialogText = dialog ? (dialog.textContent || '').slice(0, 400) : null;
      R.dialogNamesTab = dialog ? (dialog.textContent || '').includes('ZTTS 268 PDF footnotes') : null;
      const buttons = dialog ? Array.from(dialog.querySelectorAll('button')).map((b) => b.textContent || '') : [];
      R.dialogButtons = buttons;
      // --- Cancel ---
      const cancelBtn = dialog ? Array.from(dialog.querySelectorAll('button')).find((b) => /cancel/i.test(b.textContent || '')) : null;
      R.cancelFound = !!cancelBtn;
      if (cancelBtn) {
        cancelBtn.click();
        await new Promise((r) => setTimeout(r, 1000));
        const dialogAfterCancel = paneWin.document.querySelector('#ztts-notice') || paneWin.document.querySelector('dialog[open]');
        R.afterCancel = {
          prefValue: Zotero.Prefs.get(prefKeys[row.key]),
          prefUser: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.' + prefKeys[row.key]),
          dialogStillOpen: !!dialogAfterCancel,
          managerActive: !!m.active,
          managerPaused: !!m.paused,
          sessionStillAlive: !!(await readSession()).session,
        };
      }
      await closePane(paneWin);
      // Restore the pref to false before the next row / cleanup.
      Services.prefs.clearUserPref('extensions.zotero.zotero-tts.' + prefKeys[row.key]);
      await new Promise((r) => setTimeout(r, 300));
      R.prefRestoredFalse = Zotero.Prefs.get(prefKeys[row.key]) === false;
      out.rows[row.key] = R;
    }
    // Second pass for the same two rows: Close and continue.
    for (const row of rows) {
      const R = out.rows[row.key];
      if (!R.boxFound) continue;
      // Reopen and pause the Player.
      if (!m.active) {
        doc.getElementById('ztts-player-toggle').click();
        const reopenDeadline = Date.now() + 12000;
        while (Date.now() < reopenDeadline && !(m.active && m.paused === false)) await new Promise((r) => setTimeout(r, 200));
        ir.toggleReadAloudPaused();
        const pDeadline = Date.now() + 8000;
        while (Date.now() < pDeadline && !(m.active && m.paused === true)) await new Promise((r) => setTimeout(r, 200));
      }
      R.sessionAtClose = { active: !!m.active, paused: !!m.paused };
      const paneWin = openPaneSync();
      const box = await waitForBox(paneWin, row.id, 12000);
      if (!box) { await closePane(paneWin); continue; }
      box.click();
      await new Promise((r) => setTimeout(r, 600));
      const dialog = paneWin.document.querySelector('#ztts-notice') || paneWin.document.querySelector('dialog[open]');
      const confirmBtn = dialog ? Array.from(dialog.querySelectorAll('button')).find((b) => /close and continue/i.test(b.textContent || '')) : null;
      R.closeFound = !!confirmBtn;
      if (confirmBtn) {
        confirmBtn.click();
        await new Promise((r) => setTimeout(r, 1500));
        const dialogAfterClose = paneWin.document.querySelector('#ztts-notice') || paneWin.document.querySelector('dialog[open]');
        R.afterClose = {
          prefValue: Zotero.Prefs.get(prefKeys[row.key]),
          prefUser: Services.prefs.prefHasUserValue('extensions.zotero.zotero-tts.' + prefKeys[row.key]),
          dialogStillOpen: !!dialogAfterClose,
          managerActive: !!m.active,
          managerPaused: !!m.paused,
          playerFrameHidden: doc.getElementById('ztts-player-frame')?.hidden ?? null,
          popupStill: !!doc.querySelector('.read-aloud-popup'),
          settingsWindowStillOpen: !!Services.wm.getMostRecentWindow('zotero:pref'),
          sessionGone: !!(await readSession()).session === false,
        };
        // Restore the pref to false for the next row / cleanup.
        Services.prefs.clearUserPref('extensions.zotero.zotero-tts.' + prefKeys[row.key]);
        await new Promise((r) => setTimeout(r, 300));
        R.prefRestoredAfterClose = Zotero.Prefs.get(prefKeys[row.key]) === false;
      }
      await closePane(paneWin);
    }
  } finally {
    // Close the player and erase the fixture.
    for (const r of (Zotero.Reader._readers || [])) {
      try { r._internalReader.toggleReadAloudPopup(false); } catch (e) {}
    }
    await new Promise((r) => setTimeout(r, 500));
    for (const item of cleanupItems) {
      try { await item.eraseTx(); } catch (e) { out.eraseError = String(e); }
    }
    const remaining = await (async () => { const s = new Zotero.Search(); s.addCondition('title', 'is', 'ZTTS 268'); return s.search(); })();
    out.remaining268Items = remaining;
    // Close the settings window BEFORE restoring: the checkbox bindings
    // flush their values over a restore if the window closes afterwards.
    const settingsWin = Services.wm.getMostRecentWindow('zotero:pref');
    if (settingsWin) settingsWin.close();
    const closeDeadline = Date.now() + 5000;
    while (Date.now() < closeDeadline && Services.wm.getMostRecentWindow('zotero:pref')) await new Promise((r) => setTimeout(r, 150));
    out.settingsClosed = !Services.wm.getMostRecentWindow('zotero:pref');
    restoreState();
    out.restored = true;
    out.memoryRestoredUser = Services.prefs.prefHasUserValue(memKey);
    out.cacheRestored = Zotero.Prefs.get('zotero-tts.cacheAudio');
    out.autoplayRestored = Services.prefs.getIntPref('media.autoplay.default', null);
    out.pdfMarkersRestored = Zotero.Prefs.get(prefKeys.markers);
    out.pdfNotesRestored = Zotero.Prefs.get(prefKeys.notes);
    Zotero.getMainWindow().minimize();
    out.windowState = Zotero.getMainWindow().windowState;
  }
  out.pass = out.rows.markers?.dialogFound === true && out.rows.markers?.dialogNamesTab === true
    && out.rows.markers?.afterCancel?.prefValue === false && out.rows.markers?.afterCancel?.managerActive === true
    && out.rows.markers?.afterCancel?.managerPaused === true
    && out.rows.markers?.afterClose?.prefValue === true && out.rows.markers?.afterClose?.managerActive === false
    && out.rows.notes?.dialogFound === true && out.rows.notes?.dialogNamesTab === true
    && out.rows.notes?.afterCancel?.prefValue === false && out.rows.notes?.afterCancel?.managerActive === true
    && out.rows.notes?.afterCancel?.managerPaused === true
    && out.rows.notes?.afterClose?.prefValue === true && out.rows.notes?.afterClose?.managerActive === false;
  return JSON.stringify(out, null, 1);
})()
