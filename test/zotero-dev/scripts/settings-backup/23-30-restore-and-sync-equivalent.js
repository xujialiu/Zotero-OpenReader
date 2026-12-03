// #293 allowed equivalent: fetch a server backup, parse/apply it with the
// source-backed settings-backup core (no FilePicker or native prompt), then
// let the real settings-sync transport reconcile older remote speed/volume.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const webdav = S.loopbackFixture;
  const base = String(webdav.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${webdav.username}:${webdav.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const sharedURL = base + '/zotero-tts-shared-settings.json';
  const machineFile = S.settingsCasesBaseline?.machineFilename;
  if (!machineFile || !S.settingsCasesBaseline) throw new Error('settings backup baseline or machine filename is missing');
  if (p.getBoolPref(prefix + 'webdav.enabled') !== true) throw new Error('loopback folder must be enabled for the server backup path');

  // The local speed is already 1.25×. The volume differs, so the backup will
  // make one ordinary preference change while speed remains unchanged.
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', false);
  p.setBoolPref(prefix + 'webdav.syncPositions', false);
  p.setIntPref(prefix + 'readAloud.speedPercent', 125);
  p.setIntPref(prefix + 'readAloud.volume', 50);
  const preStateText = p.getStringPref(prefix + 'webdav.syncState');
  const preState = JSON.parse(preStateText);
  const preSpeedStamp = preState.stamps?.['readAloud.speedPercent'] ?? 0;
  const preVolumeStamp = preState.stamps?.['readAloud.volume'] ?? 0;
  const remoteTs = Math.max(preSpeedStamp, preVolumeStamp, Date.now()) + 500;

  const sharedGet = await fetch(sharedURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  if (sharedGet.status !== 200) throw new Error(`shared settings baseline GET returned ${sharedGet.status}`);
  const shared = JSON.parse(await sharedGet.text());
  if (shared.format !== 'zotero-tts-shared-settings' || shared.version !== 1 || !Array.isArray(shared.items)) throw new Error('shared settings file shape is invalid');
  const newerItems = [
    { key: 'readAloud.speedPercent', value: 150, ts: remoteTs, by: 'peer-old' },
    { key: 'readAloud.volume', value: 80, ts: remoteTs, by: 'peer-old' },
  ];
  const changedKeys = new Set(newerItems.map((item) => item.key));
  const remoteBody = JSON.stringify({ format: shared.format, version: shared.version, items: shared.items.filter((item) => !changedKeys.has(item.key)).concat(newerItems).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)) });
  const sharedPut = await fetch(sharedURL, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: remoteBody, cache: 'no-store', redirect: 'error' });
  if (sharedPut.status !== 201 && sharedPut.status !== 204) throw new Error(`older peer edits PUT returned ${sharedPut.status}`);

  const backupBody = JSON.stringify({
    format: 'zotero-tts-settings',
    version: 1,
    pluginVersion: '1.17.7-beta3',
    exportedAt: new Date().toISOString(),
    machine: 'peer-backup',
    settings: { 'readAloud.speedPercent': 125, 'readAloud.volume': 75 },
  }, null, 2) + '\n';
  const backupURL = base + '/' + machineFile;
  const backupPut = await fetch(backupURL, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: backupBody, cache: 'no-store', redirect: 'error' });
  if (backupPut.status !== 201 && backupPut.status !== 204) throw new Error(`server backup staging PUT returned ${backupPut.status}`);

  // Ensure the backup restore time is later than the deliberately newer but
  // still-unseen remote items.
  while (Date.now() <= remoteTs + 1000) await sleep(100);
  const backupGet = await fetch(backupURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  if (backupGet.status !== 200) throw new Error(`server backup GET returned ${backupGet.status}`);
  const backupText = await backupGet.text();
  const moduleSource = await IOUtils.readUTF8(Zotero.ZoteroTTSRun.params.backupCoreBundlePath);
  const sourceModule = new Function(moduleSource + '\nreturn OpenReaderSettingsBackup;')();
  if (typeof sourceModule?.parseBackup !== 'function' || typeof sourceModule?.applyBackup !== 'function') throw new Error('source-backed backup core did not load');
  const parsed = sourceModule.parseBackup(backupText);
  const adapter = {
    get(name) {
      const type = Services.prefs.getPrefType(name);
      try {
        if (type === Services.prefs.PREF_STRING) return Services.prefs.getStringPref(name);
        if (type === Services.prefs.PREF_INT) return Services.prefs.getIntPref(name);
        if (type === Services.prefs.PREF_BOOL) return Services.prefs.getBoolPref(name);
      } catch {}
      return undefined;
    },
    set(name, value) {
      if (typeof value === 'string') Services.prefs.setStringPref(name, value);
      else if (typeof value === 'boolean') Services.prefs.setBoolPref(name, value);
      else if (typeof value === 'number' && Number.isInteger(value)) Services.prefs.setIntPref(name, value);
      else throw new Error(`unsupported settings restore value type for ${name}`);
    },
  };
  const applied = sourceModule.applyBackup(adapter, parsed);
  const restoredAtState = JSON.parse(p.getStringPref(prefix + 'webdav.syncState'));
  const speedStampAfterRestore = restoredAtState.stamps?.['readAloud.speedPercent'] ?? null;
  const volumeStampAfterRestore = restoredAtState.stamps?.['readAloud.volume'] ?? null;
  const localAfterRestore = { speed: p.getIntPref(prefix + 'readAloud.speedPercent'), volume: p.getIntPref(prefix + 'readAloud.volume') };

  // Let the real transport perform the next sync. Its switch-on run should
  // push both restored values over the unseen, older remote edits.
  p.setBoolPref(prefix + 'webdav.syncSettings', true);
  const syncBy = Date.now() + 15000;
  let sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  while (Date.now() < syncBy) {
    sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!sync.transport?.running && sync.transport?.lastTrigger === 'switch-on') break;
    await sleep(150);
  }
  if (sync.transport?.running || sync.transport?.lastOutcome !== 'ok') throw new Error('settings sync after backup restore did not settle successfully');
  const sharedResult = JSON.parse(await Zotero.ZoteroTTS.diagnostics.sharedSettings());
  const items = sharedResult.items ?? [];
  const speedItem = items.find((item) => item.key === 'readAloud.speedPercent') ?? null;
  const volumeItem = items.find((item) => item.key === 'readAloud.volume') ?? null;
  const remoteSpeed = speedItem?.value ?? null;
  const remoteVolume = volumeItem?.value ?? null;
  const machine = sync.machine;
  return JSON.stringify({
    step: '293-server-backup-restore-equivalent',
    backupGetStatus: backupGet.status,
    backupFormatValid: parsed.ignored?.length === 0,
    applied,
    restoreTimeAfterRemote: Date.now() > remoteTs,
    remoteEditTs: remoteTs,
    localAfterRestore,
    localSpeedStampAfterRestore: speedStampAfterRestore,
    localVolumeStampAfterRestore: volumeStampAfterRestore,
    syncTrigger: sync.transport.lastTrigger,
    syncOutcome: sync.transport.lastOutcome,
    adopted: sync.transport.adopted,
    pushed: sync.transport.pushed,
    uploaded: sync.transport.uploaded,
    remoteSpeed,
    remoteVolume,
    remoteSpeedTs: speedItem?.ts ?? null,
    remoteVolumeTs: volumeItem?.ts ?? null,
    remoteByThisMachine: !!machine && speedItem?.by === machine && volumeItem?.by === machine,
    ordinaryRestoreStampsOutrankRemote: speedStampAfterRestore > remoteTs && volumeStampAfterRestore > remoteTs,
    nativeFilePickerUsed: false,
    restoreMechanism: 'server GET + source-backed applyBackup + live settings sync',
  });
})();
