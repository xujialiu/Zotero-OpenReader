// Snapshot settings-sync/backup state before #291–#294 and suspend only the
// position transport; every server read remains inside the loopback fixture.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const read = (name) => {
    const key = prefix + name;
    const type = p.getPrefType(key);
    let value = null;
    try {
      if (type === p.PREF_STRING) value = p.getStringPref(key);
      else if (type === p.PREF_INT) value = p.getIntPref(key);
      else if (type === p.PREF_BOOL) value = p.getBoolPref(key);
    } catch {}
    return { type, user: p.prefHasUserValue(key), value };
  };
  const snapshotBranch = (branch) => {
    const records = {};
    const names = p.getChildList(prefix + branch);
    for (const name of names) records[name.slice(prefix.length)] = read(name.slice(prefix.length));
    return records;
  };
  if (!S.isolate?.baseline || !S.loopbackFixture || !S.fixture?.key) throw new Error('isolated settings baseline, loopback server or EPUB fixture missing');
  if (!S.settingsCasesBaseline) {
    const fields = ['webdav.enabled', 'webdav.syncPositions', 'webdav.syncSettings', 'webdav.autoUploadSettings', 'webdav.url', 'webdav.username', 'webdav.password', 'webdav.machineId', 'webdav.syncState', 'readAloud.speedPercent', 'readAloud.volume', 'readAloud.defaultVoice', 'readAloud.memory'];
    const prefs = {};
    for (const name of fields) prefs[name] = read(name);
    const documentVoices = snapshotBranch('documentVoices.');
    const documentReplacements = snapshotBranch('documentReplacements.');
    const webdav = S.loopbackFixture;
    const base = String(webdav.url).replace(/\/+$/, '');
    const authBytes = new TextEncoder().encode(`${webdav.username}:${webdav.password}`);
    let binary = '';
    for (const byte of authBytes) binary += String.fromCharCode(byte);
    const auth = 'Basic ' + btoa(binary);
    const sharedURL = base + '/zotero-tts-shared-settings.json';
    const sharedResponse = await fetch(sharedURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
    let sharedText = null;
    if (sharedResponse.status === 200) sharedText = await sharedResponse.text();
    else if (sharedResponse.status !== 404) throw new Error(`shared-settings baseline GET returned ${sharedResponse.status}`);
    const files = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsFiles());
    if (files.error || !Array.isArray(files.files)) throw new Error('loopback file listing failed before settings cases');
    S.settingsCasesBaseline = {
      prefs,
      documentVoices,
      documentReplacements,
      sharedText,
      files: files.files.map((file) => file.name),
      machineFilename: JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload()).filename,
    };
  }

  // The position transport is not part of #291–#294; keep it suspended while
  // settings sync and server backups are exercised.
  p.setBoolPref(prefix + 'webdav.syncPositions', false);
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', false);
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  const deadline = Date.now() + 15000;
  let sync;
  while (Date.now() < deadline) {
    sync = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!sync.transport?.running && !sync.shared?.transport?.running && !upload.autoUpload?.pending && !settings.transport?.running) break;
    await sleep(250);
  }
  sync ??= JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
  const voiceKey = `documentVoices.user/${S.fixture.key}`;
  const replacementKey = `documentReplacements.user/${S.fixture.key}`;
  const currentVoice = S.settingsCasesBaseline.documentVoices[voiceKey] ?? null;
  S.settingsCaseTarget = { voiceKey, replacementKey, currentVoice };
  const voiceRec = currentVoice?.value ? JSON.parse(currentVoice.value) : null;
  return JSON.stringify({
    step: 'settings-cases-baseline',
    allSettingsSwitches: {
      folder: p.getBoolPref(prefix + 'webdav.enabled'),
      positionSync: p.getBoolPref(prefix + 'webdav.syncPositions'),
      settingsSync: p.getBoolPref(prefix + 'webdav.syncSettings'),
      backup: p.getBoolPref(prefix + 'webdav.autoUploadSettings'),
    },
    localRows: JSON.parse(await Zotero.ZoteroTTS.diagnostics.position()).database?.rows ?? null,
    documentVoiceKeys: Object.keys(S.settingsCasesBaseline.documentVoices).length,
    replacementKeys: Object.keys(S.settingsCasesBaseline.documentReplacements).length,
    targetVoiceExists: !!currentVoice?.user || !!currentVoice?.value,
    targetVoiceId: voiceRec?.voice?.id ?? null,
    targetVoiceManual: voiceRec?.manual ?? null,
    targetReplacementExists: !!S.settingsCasesBaseline.documentReplacements[replacementKey]?.value,
    sharedSettingsFileExisted: S.settingsCasesBaseline.sharedText !== null,
    settingsFilesBefore: S.settingsCasesBaseline.files.length,
    positionFolder: sync.folder,
  });
})();
