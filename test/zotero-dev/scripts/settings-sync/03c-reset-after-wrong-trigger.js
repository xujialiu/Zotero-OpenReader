// Restore the single mistakenly released peer voice while the isolated
// folder is off; the earlier attempt did not include a disable condition.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const applyPref = (name, rec) => {
    const full = prefix + name;
    if (!rec?.user) { if (p.prefHasUserValue(full)) p.clearUserPref(full); return; }
    if (rec.type === p.PREF_STRING) p.setStringPref(full, String(rec.value ?? ''));
    else if (rec.type === p.PREF_INT) p.setIntPref(full, Number(rec.value));
    else if (rec.type === p.PREF_BOOL) p.setBoolPref(full, !!rec.value);
    else throw new Error(`cannot restore pref type for ${name}`);
  };
  const restoreBranch = (branch, baseline) => {
    const fullBranch = prefix + branch;
    const keep = new Set(Object.keys(baseline ?? {}).map((suffix) => prefix + suffix));
    for (const full of p.getChildList(fullBranch)) if (!keep.has(full) && p.prefHasUserValue(full)) p.clearUserPref(full);
    for (const [suffix, rec] of Object.entries(baseline ?? {})) {
      const name = suffix.slice(branch.length);
      applyPref(branch + name, rec);
    }
  };
  if (!S.settingsCasesBaseline || !S.settingsCaseTarget) throw new Error('settings case baseline is missing');
  p.setBoolPref(prefix + 'webdav.enabled', false);
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  p.setBoolPref(prefix + 'webdav.syncPositions', false);
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', false);
  const quietBy = Date.now() + 15000;
  while (Date.now() < quietBy) {
    const settings = JSON.parse(Zotero.ZoteroTTS.diagnostics.settingsSync());
    const positions = JSON.parse(Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (!settings.transport?.running && !positions.transport?.running && !positions.shared?.transport?.running && !upload.autoUpload?.pending) break;
    await sleep(200);
  }

  restoreBranch('documentVoices.', S.settingsCasesBaseline.documentVoices);
  restoreBranch('documentReplacements.', S.settingsCasesBaseline.documentReplacements);
  applyPref('readAloud.speedPercent', S.settingsCasesBaseline.prefs['readAloud.speedPercent']);
  applyPref('webdav.syncState', S.isolate.baseline['webdav.syncState']);

  const webdav = S.loopbackFixture;
  const base = String(webdav.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${webdav.username}:${webdav.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const sharedURL = base + '/zotero-tts-shared-settings.json';
  const deletion = await fetch(sharedURL, { method: 'DELETE', headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  const absent = await fetch(sharedURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  if (deletion.status !== 204 || absent.status !== 404) throw new Error('shared settings file did not return to its empty baseline');

  const key = S.settingsCaseTarget.voiceKey;
  const fullVoice = prefix + key;
  const voiceNow = Services.prefs.prefHasUserValue(fullVoice) ? JSON.parse(Services.prefs.getStringPref(fullVoice)) : null;
  const baselineVoice = S.settingsCasesBaseline.documentVoices[key]?.value ? JSON.parse(S.settingsCasesBaseline.documentVoices[key].value) : null;
  const syncStateRestored = (() => {
    const rec = S.isolate.baseline['webdav.syncState'];
    return p.prefHasUserValue(prefix + 'webdav.syncState') === !!rec?.user;
  })();
  return JSON.stringify({
    step: '291-reset-after-wrong-trigger',
    sharedFileDeleteStatus: deletion.status,
    sharedFileAbsentStatus: absent.status,
    documentVoiceRestored: JSON.stringify(voiceNow) === JSON.stringify(baselineVoice),
    documentReplacementsKeys: Object.keys(S.settingsCasesBaseline.documentReplacements).length,
    speedPercentRestored: p.getIntPref(prefix + 'readAloud.speedPercent') === S.settingsCasesBaseline.prefs['readAloud.speedPercent'].value,
    syncStateRestored,
    webdavFolderOff: p.getBoolPref(prefix + 'webdav.enabled') === false,
  });
})();
