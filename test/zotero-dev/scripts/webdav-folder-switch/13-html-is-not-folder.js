// Issue #269: a 200 HTML landing page is refused by both Test connection and
// Enable. The isolated test DAV destination remains a positive control.
// No file picker is opened; credentials are blanked before the local request.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const state = run.state;
  const params = run.params;
  const P = 'extensions.zotero.zotero-tts.';
  const baseline = state.acceptance269276?.prefs;
  const expectedUrl = state.acceptance269276?.expectedUrl;
  const out = { step: 'webdav-folder-switch-269', ok: false };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const full = (key) => P + key;
  const setString = (key, value) => Services.prefs.setStringPref(full(key), value);
  const setBool = (key, value) => Services.prefs.setBoolPref(full(key), value);
  const restore = (key) => {
    const saved = baseline?.[full(key)];
    if (!saved) throw new Error('baseline missing ' + key);
    if (!saved.hasUserValue) {
      if (Services.prefs.prefHasUserValue(full(key))) Services.prefs.clearUserPref(full(key));
    } else if (saved.type === 32) Services.prefs.setStringPref(full(key), saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(full(key), saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(full(key), saved.value);
  };
  const safeError = (error) => String(error?.message ?? error)
    .replaceAll(expectedUrl ?? '', '<test WebDAV destination>')
    .replaceAll(params.htmlBaseURL, '<local HTML endpoint>')
    .replace(/https?:\/\/[^\s"']+/g, '<url>');
  let win = null;
  let touched = false;
  try {
    if (!baseline || !expectedUrl) throw new Error('acceptance baseline or test destination is missing');
    if (Zotero.Prefs.get(full('webdav.url'), true) !== expectedUrl) throw new Error('test WebDAV destination no longer matches the READY record');
    touched = true;
    for (const key of ['webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) setBool(key, false);
    setBool('webdav.enabled', false);
    out.testDestinationMatchesAtStart = true;
    out.syncSwitchesOffAtStart = ['webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']
      .every((key) => Zotero.Prefs.get(full(key), true) === false);

    const host = Zotero.getMainWindow();
    host.restore();
    win = Services.wm.getMostRecentWindow('zotero:pref');
    if (win) {
      win.close();
      const until = Date.now() + 4000;
      while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < until) await sleep(100);
    }
    Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
    const paneUntil = Date.now() + 12000;
    while (Date.now() < paneUntil) {
      win = Services.wm.getMostRecentWindow('zotero:pref');
      if (win?.Zotero_Preferences) {
        try { await win.Zotero_Preferences.navigateToPane('zotero-tts-pane'); } catch {}
        if (win.document.getElementById('ztts-webdav-enable')) break;
      }
      await sleep(200);
    }
    if (!win?.document.getElementById('ztts-webdav-enable')) throw new Error('WebDAV pane did not become ready');
    win.focus();
    const doc = win.document;
    const line = () => doc.getElementById('ztts-webdav-message')?.textContent ?? '';
    const clickAndWait = async (button, transient, timeoutMs = 12000) => {
      const before = line();
      button.click();
      let sawTransient = false;
      const deadline = Date.now() + timeoutMs;
      const started = Date.now();
      let text = before;
      while (Date.now() < deadline) {
        await sleep(25);
        text = line();
        if (text === transient) sawTransient = true;
        if (text && text !== transient && (sawTransient || text !== before || Date.now() - started >= 1000)) return text;
      }
      return text;
    };
    const warning = 'Warning: http:// is not encrypted, so the password and the settings sent here, API keys included, can be read on the way. Use https:// if the server supports it.';

    // No real credentials leave Zotero for the local HTML landing page.
    setString('webdav.url', params.htmlBaseURL + '/landing/');
    setString('webdav.username', '');
    setString('webdav.password', '');
    touched = true;
    await sleep(250);
    const testLine = await clickAndWait(doc.getElementById('ztts-webdav-test'), 'Testing…');
    out.htmlTestConnection = {
      refused: testLine.startsWith('Connection failed: The address did not return a WebDAV folder. Check the folder URL.'),
      httpWarning: testLine.endsWith(warning),
      folderStayedOff: Zotero.Prefs.get(full('webdav.enabled'), true) === false,
    };
    const enableLine = await clickAndWait(doc.getElementById('ztts-webdav-enable'), 'Checking…');
    out.htmlEnable = {
      refused: enableLine.startsWith('Connection failed: The address did not return a WebDAV folder. Check the folder URL.'),
      httpWarning: enableLine.endsWith(warning),
      folderStayedOff: Zotero.Prefs.get(full('webdav.enabled'), true) === false,
      buttonLabel: doc.getElementById('ztts-webdav-enable').getAttribute('label'),
    };

    // Positive protocol control: the local server returns a real DAV
    // 207 multistatus with a collection property and no child files. Keep
    // the test account's credentials out of loopback requests.
    setString('webdav.url', params.htmlBaseURL + '/dav/');
    setString('webdav.username', '');
    setString('webdav.password', '');
    await sleep(250);
    const positiveLine = await clickAndWait(doc.getElementById('ztts-webdav-test'), 'Testing…');
    out.localDavTestConnection = {
      connected: positiveLine.startsWith('Connected to http://127.0.0.1:') && positiveLine.includes('/dav/. '),
      httpWarning: /Warning: http:\/\//.test(positiveLine),
      folderStayedOff: Zotero.Prefs.get(full('webdav.enabled'), true) === false,
    };
    const listing = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsFiles());
    out.localDavListing = {
      succeeded: Array.isArray(listing.files),
      fileCount: Array.isArray(listing.files) ? listing.files.length : null,
    };
    await clickAndWait(doc.getElementById('ztts-webdav-enable'), 'Checking…');
    const enabled = Zotero.Prefs.get(full('webdav.enabled'), true) === true;
    out.localDavEnable = { enabled, buttonLabel: doc.getElementById('ztts-webdav-enable').getAttribute('label') };
    if (enabled) {
      doc.getElementById('ztts-webdav-enable').click();
      const offDeadline = Date.now() + 5000;
      while (Date.now() < offDeadline && Zotero.Prefs.get(full('webdav.enabled'), true) !== false) await sleep(100);
    }
    out.localDavDisabledAfterCheck = Zotero.Prefs.get(full('webdav.enabled'), true) === false;
    const requestLog = JSON.parse((await Zotero.HTTP.request('GET', params.htmlBaseURL + '/__stats', { timeout: 3000 })).responseText).requests;
    out.htmlEndpointRequestCount = requestLog.filter((request) => request.path === '/landing/').length;
    out.localDavRequestCount = requestLog.filter((request) => request.path === '/dav/').length;
    for (const key of ['webdav.url', 'webdav.username', 'webdav.password']) restore(key);
    await sleep(300);
    out.testDestinationRestoredBeforeCleanup = Zotero.Prefs.get(full('webdav.url'), true) === expectedUrl;
    out.configuredRemoteDavCredentialsAvailable = !!baseline[full('webdav.username')].value && !!baseline[full('webdav.password')].value;
    out.ok = out.testDestinationMatchesAtStart && out.syncSwitchesOffAtStart
      && out.htmlTestConnection.refused && out.htmlTestConnection.httpWarning && out.htmlTestConnection.folderStayedOff
      && out.htmlEnable.refused && out.htmlEnable.httpWarning && out.htmlEnable.folderStayedOff
      && out.htmlEnable.buttonLabel === 'Enable' && out.localDavTestConnection.connected
      && out.localDavTestConnection.httpWarning && out.localDavTestConnection.folderStayedOff
      && out.localDavListing.succeeded && out.localDavListing.fileCount === 0
      && out.localDavEnable.enabled && out.localDavEnable.buttonLabel === 'Disable'
      && out.localDavDisabledAfterCheck && out.htmlEndpointRequestCount >= 2 && out.localDavRequestCount >= 3;
  } catch (error) {
    out.error = safeError(error);
  } finally {
    // Restore all WebDAV values and user-value flags exactly, then close the
    // test pane. The three automatic transports remain suspended throughout.
    try { setBool('webdav.enabled', false); } catch {}
    if (touched && baseline) {
      for (const key of ['webdav.url', 'webdav.username', 'webdav.password', 'webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']) {
        try { restore(key); } catch (error) { (out.restoreErrors ??= []).push(key + ': ' + safeError(error)); }
      }
    }
    try { win = Services.wm.getMostRecentWindow('zotero:pref'); if (win) win.close(); } catch {}
    const closeUntil = Date.now() + 4000;
    while (Services.wm.getMostRecentWindow('zotero:pref') && Date.now() < closeUntil) await sleep(100);
    try { Zotero.getMainWindow().minimize(); } catch {}
    try {
      const pos = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
      const up = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
      const ss = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
      out.cleanup = {
        folderOff: pos.folder === false,
        syncSwitchesOff: ['webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings']
          .every((key) => Zotero.Prefs.get(full(key), true) === false),
        transportsQuiet: !pos.transport?.running && !pos.shared?.transport?.running && !ss.transport?.running && !up.autoUpload?.pending,
        testDestinationRestored: Zotero.Prefs.get(full('webdav.url'), true) === expectedUrl,
        hostWindowState: Zotero.getMainWindow().windowState,
      };
    } catch (error) { out.cleanupError = safeError(error); }
    out.ok = out.ok && out.cleanup?.folderOff === true && out.cleanup?.syncSwitchesOff === true
      && out.cleanup?.transportsQuiet === true && out.cleanup?.testDestinationRestored === true
      && !out.restoreErrors?.length;
  }
  return JSON.stringify(out);
})()
