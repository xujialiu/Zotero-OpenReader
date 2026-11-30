// Issues #270 and #272 (items 6.22–6.23). Runs against a local, in-memory
// DAV store only. It exercises the quiet-period timer, the document-change
// notification, the generated backup contents, and a preference snapshot
// round trip without opening native file dialogs.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const baseline = state.acceptance269276?.prefs;
  const P = 'extensions.zotero.zotero-tts.';
  const out = { step: 'settings-backup-270-272-local-dav', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const full = (key) => P + key;
  const localURL = params.localDavURL.endsWith('/') ? params.localDavURL : params.localDavURL + '/';
  const localSnap = {};
  const changedPrefs = ['readAloud.sentenceDelayMs'];
  const testRow = (text, readAs) => ({ text, readAs, mode: 'exact', matchCase: true });
  const readSnapshot = (name) => {
    const type = Services.prefs.getPrefType(name);
    const value = type === 32 ? Services.prefs.getStringPref(name)
      : type === 64 ? Services.prefs.getIntPref(name)
      : type === 128 ? Services.prefs.getBoolPref(name) : null;
    return { type, hasUserValue: Services.prefs.prefHasUserValue(name), value };
  };
  const writeValue = (name, snapshot) => {
    if (!snapshot.hasUserValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (snapshot.type === 32) Services.prefs.setStringPref(name, snapshot.value);
    else if (snapshot.type === 64) Services.prefs.setIntPref(name, snapshot.value);
    else if (snapshot.type === 128) Services.prefs.setBoolPref(name, snapshot.value);
  };
  const restore = (key) => {
    const snapshot = baseline?.[full(key)] ?? localSnap[key];
    if (!snapshot) throw new Error('missing snapshot for ' + key);
    writeValue(full(key), snapshot);
  };
  const safeError = (error) => String(error?.message ?? error)
    .replaceAll(localURL, '<local in-memory DAV>')
    .replaceAll(state.acceptance269276?.expectedUrl ?? '', '<test WebDAV destination>')
    .replace(/https?:\/\/[^\s"']+/g, '<url>');
  const uploadState = async () => {
    const d = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    return {
      uploads: d.autoUpload?.uploads ?? null,
      pending: d.autoUpload?.pending ?? null,
      lastOutcome: d.autoUpload?.lastOutcome ?? null,
      lastCount: d.autoUpload?.lastCount ?? null,
      filename: d.filename ?? null,
    };
  };
  const serverState = async () => JSON.parse((await Zotero.HTTP.request('GET', params.serverBaseURL + '/__stats', { timeout: 5000 })).responseText);
  const putCount = (stats) => stats.requests.filter((request) => request.method === 'PUT').length;
  const waitForUpload = async (wanted, timeoutMs = 22000) => {
    const started = Date.now();
    let latest = await uploadState();
    while (Date.now() - started < timeoutMs) {
      if (latest.uploads === wanted && latest.pending === false && latest.lastOutcome === 'ok') return { latest, elapsedMs: Date.now() - started };
      await sleep(200);
      latest = await uploadState();
    }
    return { latest, elapsedMs: Date.now() - started };
  };
  const waitQuietAfterOff = async () => {
    await sleep(10500);
    return uploadState();
  };
  const getBackup = async (filename) => {
    const response = await Zotero.HTTP.request('GET', localURL + encodeURIComponent(filename), { timeout: 5000 });
    return JSON.parse(response.responseText);
  };
  let win = null;
  let item = null;
  let docPrefName = null;
  let filename = null;
  let autoWasEnabled = false;
  let folderWasEnabled = false;
  let switchedToLocal = false;
  let docKeyExisted = false;
  let touchedSettings = false;
  try {
    if (!baseline) throw new Error('acceptance baseline is missing');
    for (const key of changedPrefs) localSnap[key] = readSnapshot(full(key));
    localSnap['webdav.url'] = baseline[full('webdav.url')];
    localSnap['webdav.username'] = baseline[full('webdav.username')];
    localSnap['webdav.password'] = baseline[full('webdav.password')];
    localSnap['webdav.enabled'] = baseline[full('webdav.enabled')];
    localSnap['webdav.syncPositions'] = baseline[full('webdav.syncPositions')];
    localSnap['webdav.syncSettings'] = baseline[full('webdav.syncSettings')];
    localSnap['webdav.autoUploadSettings'] = baseline[full('webdav.autoUploadSettings')];
    localSnap['readAloud.speedPercent'] = baseline[full('readAloud.speedPercent')];
    localSnap['readAloud.replacements'] = baseline[full('readAloud.replacements')];
    localSnap['documentReplacementsChanged'] = baseline[full('documentReplacementsChanged')];
    localSnap['readAloud.volume'] = baseline[full('readAloud.volume')];
    folderWasEnabled = Services.prefs.getBoolPref(full('webdav.enabled'), false);
    autoWasEnabled = Services.prefs.getBoolPref(full('webdav.autoUploadSettings'), false);
    touchedSettings = true;
    if (Zotero.Prefs.get(full('webdav.url'), true) !== state.acceptance269276.expectedUrl) throw new Error('configured test WebDAV URL changed before setup');
    out.remoteDestinationMatchedBeforeLocalSwitch = true;
    out.remoteTestCredentialsSet = !!Services.prefs.getStringPref(full('webdav.username'), '')
      && !!Services.prefs.getStringPref(full('webdav.password'), '');

    // The dedicated remote test account has no credentials in this disposable
    // profile; all mutating backup checks use the local in-memory DAV store.
    Services.prefs.setBoolPref(full('webdav.enabled'), false);
    Services.prefs.setBoolPref(full('webdav.syncPositions'), false);
    Services.prefs.setBoolPref(full('webdav.syncSettings'), false);
    Services.prefs.setBoolPref(full('webdav.autoUploadSettings'), false);
    Services.prefs.setStringPref(full('webdav.url'), localURL);
    Services.prefs.setStringPref(full('webdav.username'), '');
    Services.prefs.setStringPref(full('webdav.password'), '');
    switchedToLocal = true;

    const host = Zotero.getMainWindow();
    host.restore();
    win = Services.wm.getMostRecentWindow('zotero:pref');
    if (win) {
      win.close();
      const closeDeadline = Date.now() + 4000;
      while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closeDeadline) await sleep(100);
    }
    Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
    const paneDeadline = Date.now() + 12000;
    while (Date.now() < paneDeadline) {
      win = Services.wm.getMostRecentWindow('zotero:pref');
      if (win?.Zotero_Preferences) {
        try { await win.Zotero_Preferences.navigateToPane('zotero-tts-pane'); } catch {}
        if (win.document.getElementById('ztts-webdav-enable')) break;
      }
      await sleep(200);
    }
    if (!win?.document.getElementById('ztts-webdav-enable')) throw new Error('WebDAV settings pane did not become ready');
    win.focus();
    const doc = win.document;
    const waitPref = async (key, value, timeoutMs = 8000) => {
      const deadline = Date.now() + timeoutMs;
      while (Date.now() < deadline && Services.prefs.getBoolPref(full(key), !value) !== value) await sleep(100);
      return Services.prefs.getBoolPref(full(key), !value) === value;
    };
    const toggleAutoUpload = async (wanted) => {
      const input = doc.getElementById('ztts-webdav-auto-upload');
      if (!input) throw new Error('auto-upload switch not found');
      const current = Services.prefs.getBoolPref(full('webdav.autoUploadSettings'), false);
      if (current !== wanted) input.click();
      if (!(await waitPref('webdav.autoUploadSettings', wanted))) throw new Error('auto-upload switch did not change');
    };
    const enableFolder = async () => {
      if (Services.prefs.getBoolPref(full('webdav.enabled'), false)) return true;
      doc.getElementById('ztts-webdav-enable').click();
      return waitPref('webdav.enabled', true);
    };

    out.localFolderEnabled = await enableFolder();
    const initialServer = await serverState();
    out.localServerWasEmpty = initialServer.fileCount === 0 && putCount(initialServer) === 0;
    const beforeSetup = await uploadState();
    await toggleAutoUpload(true);
    const setupUpload = await waitForUpload((beforeSetup.uploads ?? 0) + 1);
    const afterSetupServer = await serverState();
    out.setupUpload = {
      uploads: setupUpload.latest.uploads,
      pending: setupUpload.latest.pending,
      lastOutcome: setupUpload.latest.lastOutcome,
      putDelta: putCount(afterSetupServer) - putCount(initialServer),
      elapsedMs: setupUpload.elapsedMs,
    };
    if (!out.localFolderEnabled || !out.localServerWasEmpty || out.setupUpload.putDelta !== 1 || out.setupUpload.lastOutcome !== 'ok') {
      throw new Error('local DAV setup upload did not settle successfully');
    }

    // 6.22: queue a setting change, then turn the backup off before the
    // ten-second timer fires. The fire must clear pending work completely.
    const speedBefore = Services.prefs.getIntPref(full('readAloud.speedPercent'));
    const speedDuring = speedBefore >= 300 ? speedBefore - 1 : speedBefore + 1;
    const offBase = await uploadState();
    const offServerBase = await serverState();
    const changeAt = Date.now();
    Services.prefs.setIntPref(full('readAloud.speedPercent'), speedDuring);
    await toggleAutoUpload(false);
    out.issue270DisabledAfterMs = Date.now() - changeAt;
    const offTimer = await waitQuietAfterOff();
    const offServer = await serverState();
    out.issue270 = {
      uploadsBefore: offBase.uploads,
      uploadsAfterTimer: offTimer.uploads,
      uploadsUnchanged: offTimer.uploads === offBase.uploads,
      pendingAfterTimer: offTimer.pending,
      putCountUnchanged: putCount(offServer) === putCount(offServerBase),
      speedChangeWasQueuedBeforeOff: speedDuring !== speedBefore,
    };
    if (!out.issue270.uploadsUnchanged || out.issue270.pendingAfterTimer !== false || !out.issue270.putCountUnchanged) {
      throw new Error('issue #270 left the disabled timer pending or uploaded while off');
    }

    // Re-enable and edit another setting in the same quiet period. The
    // switch and edit settle into exactly one successful machine-file PUT.
    const reenableBase = await uploadState();
    const reenableServerBase = await serverState();
    const resumeAt = Date.now();
    await toggleAutoUpload(true);
    const delayBefore = Services.prefs.getIntPref(full('readAloud.sentenceDelayMs'));
    localSnap['readAloud.sentenceDelayMs'] = localSnap['readAloud.sentenceDelayMs'] ?? readSnapshot(full('readAloud.sentenceDelayMs'));
    Services.prefs.setIntPref(full('readAloud.sentenceDelayMs'), delayBefore + 1);
    const resume = await waitForUpload((reenableBase.uploads ?? 0) + 1);
    await sleep(500);
    const resumeFinal = await uploadState();
    const resumeServer = await serverState();
    out.issue270Resume = {
      uploadsBefore: reenableBase.uploads,
      uploadsAfter: resumeFinal.uploads,
      uploadsDelta: (resumeFinal.uploads ?? 0) - (reenableBase.uploads ?? 0),
      pending: resumeFinal.pending,
      lastOutcome: resumeFinal.lastOutcome,
      putDelta: putCount(resumeServer) - putCount(reenableServerBase),
      elapsedMs: Date.now() - resumeAt,
    };
    if (out.issue270Resume.uploadsDelta !== 1 || out.issue270Resume.pending !== false
      || out.issue270Resume.lastOutcome !== 'ok' || out.issue270Resume.putDelta !== 1) {
      throw new Error('issue #270 did not produce exactly one successful upload after re-enable');
    }
    out.issue270.pass = true;

    // Prepare 6.23: a global row is already settled in the first upload;
    // the later save changes only one document record and its pulse.
    await toggleAutoUpload(false);
    restore('readAloud.speedPercent');
    restore('readAloud.sentenceDelayMs');
    await waitQuietAfterOff();
    const testGlobal = [testRow('ztts-compound-global', 'global replacement phrase')];
    Services.prefs.setStringPref(full('readAloud.replacements'), JSON.stringify(testGlobal));
    item = await Zotero.Attachments.importFromFile({
      file: params.replacementsFixturePath,
      libraryID: Zotero.Libraries.userLibraryID,
      title: 'ZTTS 272 document backup ' + Date.now(),
    });
    const itemID = typeof item === 'number' ? item : item.id;
    const importedItem = Zotero.Items.get(itemID);
    const docKey = String(importedItem?.key ?? '');
    if (!/^[A-Z0-9]{8}$/.test(docKey)) throw new Error('temporary document key was not an eight-character user key');
    docPrefName = 'documentReplacements.user/' + docKey;
    docKeyExisted = Services.prefs.prefHasUserValue(full(docPrefName));
    if (docKeyExisted) throw new Error('temporary document replacement key unexpectedly existed');
    const pulseSnapshot = baseline[full('documentReplacementsChanged')];
    const pulseValue = pulseSnapshot.hasUserValue ? String(pulseSnapshot.value) : '0';
    const pulseNext = () => {
      const current = Services.prefs.getStringPref(full('documentReplacementsChanged'), '0');
      Services.prefs.setStringPref(full('documentReplacementsChanged'), String(Number(current || 0) + 1));
    };

    const globalUploadBase = await uploadState();
    await toggleAutoUpload(true);
    const globalUpload = await waitForUpload((globalUploadBase.uploads ?? 0) + 1);
    const globalServer = await serverState();
    const globalBackup = await getBackup(globalUpload.latest.filename);
    const globalBackupRows = JSON.parse(globalBackup.settings['readAloud.replacements'] ?? '[]');
    out.issue272BaselineUpload = {
      settled: globalUpload.latest.lastOutcome === 'ok' && globalUpload.latest.pending === false,
      globalRowCount: globalBackupRows.length,
      documentKeyAbsent: !(docPrefName in globalBackup.settings),
      putDelta: putCount(globalServer) - putCount(afterSetupServer),
    };
    if (!out.issue272BaselineUpload.settled || globalBackupRows.length !== 1 || !out.issue272BaselineUpload.documentKeyAbsent) {
      throw new Error('document-only backup precondition did not settle');
    }

    const docRowV1 = testRow('ztts-document-only-' + docKey.toLowerCase(), 'document phrase one');
    const docRecordV1 = { rows: [docRowV1], ts: Date.now() };
    const docUploadBase = await uploadState();
    const docServerBase = await serverState();
    Services.prefs.setStringPref(full(docPrefName), JSON.stringify(docRecordV1));
    pulseNext();
    const docUpload = await waitForUpload((docUploadBase.uploads ?? 0) + 1);
    const docServer = await serverState();
    const docBackup = await getBackup(docUpload.latest.filename);
    const savedDocV1 = JSON.parse(docBackup.settings[docPrefName] ?? 'null');
    const savedGlobalV1 = JSON.parse(docBackup.settings['readAloud.replacements'] ?? '[]');
    out.issue272DocumentSave = {
      uploadsDelta: (docUpload.latest.uploads ?? 0) - (docUploadBase.uploads ?? 0),
      putDelta: putCount(docServer) - putCount(docServerBase),
      pending: docUpload.latest.pending,
      lastOutcome: docUpload.latest.lastOutcome,
      documentKeyPresent: docPrefName in docBackup.settings,
      documentRowCount: savedDocV1?.rows?.length ?? null,
      documentRowMatches: savedDocV1?.rows?.[0]?.text === docRowV1.text && savedDocV1?.rows?.[0]?.readAs === docRowV1.readAs,
      globalRowsUnchanged: JSON.stringify(savedGlobalV1) === JSON.stringify(testGlobal),
    };
    if (out.issue272DocumentSave.uploadsDelta !== 1 || out.issue272DocumentSave.putDelta !== 1
      || out.issue272DocumentSave.pending !== false || out.issue272DocumentSave.lastOutcome !== 'ok'
      || !out.issue272DocumentSave.documentKeyPresent || out.issue272DocumentSave.documentRowCount !== 1
      || !out.issue272DocumentSave.documentRowMatches || !out.issue272DocumentSave.globalRowsUnchanged) {
      throw new Error('issue #272 document-only save was not captured exactly once in the machine backup');
    }

    // Edit the document row alone; the same per-computer file must follow.
    const docRowV2 = { ...docRowV1, readAs: 'document phrase two' };
    const docRecordV2 = { rows: [docRowV2], ts: Date.now() + 1 };
    const editUploadBase = await uploadState();
    const editServerBase = await serverState();
    Services.prefs.setStringPref(full(docPrefName), JSON.stringify(docRecordV2));
    pulseNext();
    const editUpload = await waitForUpload((editUploadBase.uploads ?? 0) + 1);
    const editServer = await serverState();
    const editBackup = await getBackup(editUpload.latest.filename);
    const savedDocV2 = JSON.parse(editBackup.settings[docPrefName] ?? 'null');
    out.issue272FollowupEdit = {
      uploadsDelta: (editUpload.latest.uploads ?? 0) - (editUploadBase.uploads ?? 0),
      putDelta: putCount(editServer) - putCount(editServerBase),
      pending: editUpload.latest.pending,
      lastOutcome: editUpload.latest.lastOutcome,
      rowFollowsServerCopy: savedDocV2?.rows?.[0]?.readAs === docRowV2.readAs,
      oneGlobalRowPreserved: JSON.parse(editBackup.settings['readAloud.replacements'] ?? '[]').length === 1,
    };
    if (out.issue272FollowupEdit.uploadsDelta !== 1 || out.issue272FollowupEdit.putDelta !== 1
      || out.issue272FollowupEdit.pending !== false || out.issue272FollowupEdit.lastOutcome !== 'ok'
      || !out.issue272FollowupEdit.rowFollowsServerCopy || !out.issue272FollowupEdit.oneGlobalRowPreserved) {
      throw new Error('issue #272 follow-up edit did not reach the server copy');
    }

    // Isolated preference-snapshot round trip of the resulting compound file.
    await toggleAutoUpload(false);
    await waitQuietAfterOff();
    const globalBackupValue = String(editBackup.settings['readAloud.replacements']);
    const docBackupValue = String(editBackup.settings[docPrefName]);
    const mutatedGlobal = [testRow('ztts-temporary-mutated', 'temporary phrase')];
    const mutatedDoc = { rows: [testRow('temporary-document-row', 'temporary document phrase')], ts: Date.now() + 2 };
    Services.prefs.setStringPref(full('readAloud.replacements'), JSON.stringify(mutatedGlobal));
    Services.prefs.setStringPref(full(docPrefName), JSON.stringify(mutatedDoc));
    pulseNext();
    Services.prefs.setStringPref(full('readAloud.replacements'), globalBackupValue);
    Services.prefs.setStringPref(full(docPrefName), docBackupValue);
    pulseNext();
    const roundTripGlobal = JSON.parse(Services.prefs.getStringPref(full('readAloud.replacements')));
    const roundTripDoc = JSON.parse(Services.prefs.getStringPref(full(docPrefName)));
    out.compoundRoundTrip = {
      globalRows: roundTripGlobal.length,
      documentRows: roundTripDoc.rows?.length ?? null,
      globalMatchesBackup: JSON.stringify(roundTripGlobal) === JSON.stringify(JSON.parse(globalBackupValue)),
      documentMatchesBackup: JSON.stringify(roundTripDoc) === JSON.stringify(JSON.parse(docBackupValue)),
      method: 'isolated preference snapshot; native Restore dialog not opened',
    };
    if (out.compoundRoundTrip.globalRows !== 1 || out.compoundRoundTrip.documentRows !== 1
      || !out.compoundRoundTrip.globalMatchesBackup || !out.compoundRoundTrip.documentMatchesBackup) {
      throw new Error('compound replacement snapshot round trip did not match the uploaded backup');
    }
    out.issue272 = { pass: true };
    out.ok = true;
  } catch (error) {
    out.error = safeError(error);
  } finally {
    // Disable remote writes first, then restore the disposable profile and
    // erase its one machine file from the in-memory DAV server.
    try {
      if (win?.document?.getElementById('ztts-webdav-auto-upload')
        && Services.prefs.getBoolPref(full('webdav.autoUploadSettings'), false)) {
        win.document.getElementById('ztts-webdav-auto-upload').click();
      } else Services.prefs.setBoolPref(full('webdav.autoUploadSettings'), false);
    } catch { try { Services.prefs.setBoolPref(full('webdav.autoUploadSettings'), false); } catch {} }
    try {
      if (win?.document?.getElementById('ztts-webdav-enable') && Services.prefs.getBoolPref(full('webdav.enabled'), false)) {
        win.document.getElementById('ztts-webdav-enable').click();
        const until = Date.now() + 5000;
        while (Date.now() < until && Services.prefs.getBoolPref(full('webdav.enabled'), false)) await sleep(100);
      }
    } catch { try { Services.prefs.setBoolPref(full('webdav.enabled'), false); } catch {} }
    try { win = Services.wm.getMostRecentWindow('zotero:pref'); if (win) win.close(); } catch {}
    const closeUntil = Date.now() + 4000;
    while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closeUntil) await sleep(100);

    if (touchedSettings) {
      for (const key of ['readAloud.speedPercent', 'readAloud.sentenceDelayMs', 'readAloud.replacements']) {
        try { restore(key); } catch (error) { (out.restoreErrors ??= []).push(key + ': ' + safeError(error)); }
      }
      if (docPrefName && !docKeyExisted) {
        try { if (Services.prefs.prefHasUserValue(full(docPrefName))) Services.prefs.clearUserPref(full(docPrefName)); }
        catch (error) { (out.restoreErrors ??= []).push('document replacement: ' + safeError(error)); }
      }
      try { restore('documentReplacementsChanged'); } catch (error) { (out.restoreErrors ??= []).push('documentReplacementsChanged: ' + safeError(error)); }
    }
    if (switchedToLocal) {
      for (const key of ['webdav.url', 'webdav.username', 'webdav.password', 'webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) {
        try { restore(key); } catch (error) { (out.restoreErrors ??= []).push(key + ': ' + safeError(error)); }
      }
    }
    if (item) {
      try { const id = typeof item === 'number' ? item : item.id; await Zotero.Items.get(id)?.eraseTx(); } catch {}
    }
    try {
      const beforeDelete = await uploadState();
      filename = filename ?? beforeDelete.filename;
      if (filename) await Zotero.HTTP.request('DELETE', localURL + encodeURIComponent(filename), { timeout: 5000 });
    } catch {}
    // Preference restores and the off switch arm one final timer; let it fire
    // and confirm that the disabled instance drops it without a PUT.
    await sleep(10500);
    try {
      const host = Zotero.getMainWindow();
      if (host.windowState !== 2) host.minimize();
      await sleep(250);
    } catch {}
    try {
      const finalUpload = await uploadState();
      const finalServer = await serverState();
      const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
      const positionStore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
      const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
      const restoreKeys = ['webdav.url', 'webdav.username', 'webdav.password', 'webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings', 'readAloud.speedPercent', 'readAloud.sentenceDelayMs', 'readAloud.replacements', 'documentReplacementsChanged'];
      const restoreAudit = restoreKeys.map((key) => {
        const saved = baseline[full(key)] ?? localSnap[key];
        const type = Services.prefs.getPrefType(full(key));
        const hasUserValue = Services.prefs.prefHasUserValue(full(key));
        const value = type === 32 ? Services.prefs.getStringPref(full(key))
          : type === 64 ? Services.prefs.getIntPref(full(key))
          : type === 128 ? Services.prefs.getBoolPref(full(key)) : null;
        const defaultFalseDrop = ['webdav.enabled', 'webdav.autoUploadSettings'].includes(key)
          && saved?.hasUserValue === true && saved.value === false && !hasUserValue && value === false;
        return { key, valueMatches: !!saved && value === saved.value, userValueMatches: !!saved && hasUserValue === saved.hasUserValue, defaultFalseDrop };
      });
      const valueMatches = restoreAudit.every((entry) => entry.valueMatches);
      const userFlagsMatchOrDefaultDropped = restoreAudit.every((entry) => entry.userValueMatches || entry.defaultFalseDrop);
      out.cleanup = {
        settingsRestored: valueMatches && userFlagsMatchOrDefaultDropped,
        settingsValuesMatchBaseline: valueMatches,
        userValueFlagsMatchExceptGeckoDefaultDrops: userFlagsMatchOrDefaultDropped,
        defaultFalseUserValueDrops: restoreAudit.filter((entry) => entry.defaultFalseDrop).map((entry) => entry.key),
        documentPrefRemoved: !docPrefName || docKeyExisted || !Services.prefs.prefHasUserValue(full(docPrefName)),
        fixtureErased: !item || !Zotero.Items.get(typeof item === 'number' ? item : item.id),
        folderOff: position.folder === false,
        autoUploadOff: Services.prefs.getBoolPref(full('webdav.autoUploadSettings'), false) === false,
        syncSwitchesOff: Services.prefs.getBoolPref(full('webdav.syncPositions'), false) === false
          && Services.prefs.getBoolPref(full('webdav.syncSettings'), false) === false,
        pending: finalUpload.pending,
        transportsQuiet: !position.transport?.running && !position.shared?.transport?.running && !sync.transport?.running,
        localStoreFileCount: finalServer.fileCount,
        positionRows: positionStore.database?.rows ?? null,
        positionRowsMatchBaseline: positionStore.database?.rows === state.acceptance269276.positionRows,
        hostWindowState: Zotero.getMainWindow().windowState,
      };
    } catch (error) { out.cleanupError = safeError(error); }
    try { Zotero.getMainWindow().minimize(); } catch {}
    out.ok = out.ok && out.cleanup?.settingsRestored === true && out.cleanup?.documentPrefRemoved === true
      && out.cleanup?.fixtureErased === true && out.cleanup?.folderOff === true && out.cleanup?.autoUploadOff === true
      && out.cleanup?.syncSwitchesOff === true && out.cleanup?.pending === false && out.cleanup?.transportsQuiet === true
      && out.cleanup?.localStoreFileCount === 0 && out.cleanup?.positionRowsMatchBaseline === true
      && !out.restoreErrors?.length;
  }
  return JSON.stringify(out);
})()
