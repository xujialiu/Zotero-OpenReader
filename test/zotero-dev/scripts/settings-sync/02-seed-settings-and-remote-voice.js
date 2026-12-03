// Seed the isolated shared-settings file, then add a newer free System
// Document voice from a synthetic peer for issue #291.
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
  const fetchShared = async () => {
    const response = await fetch(sharedURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
    return { response, text: response.status === 200 ? await response.text() : null };
  };
  const settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  if (!S.settingsCaseTarget?.voiceKey || settings.folder !== true) throw new Error('settings sync setup is incomplete');
  p.setBoolPref(prefix + 'webdav.syncPositions', false);
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', false);
  p.setBoolPref(prefix + 'webdav.syncSettings', true);
  const deadline = Date.now() + 20000;
  let after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  while (Date.now() < deadline) {
    after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!after.transport?.running && after.transport?.lastTrigger === 'switch-on') break;
    await sleep(200);
  }
  if (after.transport?.running || after.transport?.lastOutcome !== 'ok') throw new Error('initial local settings sync did not settle successfully');
  const current = await fetchShared();
  if (current.response.status !== 200 && current.response.status !== 404) throw new Error(`shared settings seed GET returned ${current.response.status}`);
  let file = current.text ? JSON.parse(current.text) : { format: 'zotero-tts-shared-settings', version: 1, items: [] };
  if (file.format !== 'zotero-tts-shared-settings' || file.version !== 1 || !Array.isArray(file.items)) throw new Error('shared settings file shape is unexpected');
  const voiceId = 'system::osx/com.apple.voice.compact.en-IE.Moira';
  const remoteTs = Date.now() + 120000;
  const voiceRecord = { voice: { id: voiceId, lang: 'en' }, manual: true, ts: remoteTs };
  const voiceItem = { key: S.settingsCaseTarget.voiceKey, value: JSON.stringify(voiceRecord), ts: remoteTs, by: 'peer-test' };
  const items = file.items.filter((item) => item.key !== voiceItem.key).concat([voiceItem]).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const stagedText = JSON.stringify({ format: file.format, version: file.version, items });
  const put = await fetch(sharedURL, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: stagedText, cache: 'no-store', redirect: 'error' });
  if (put.status !== 201 && put.status !== 204) throw new Error(`peer Document voice PUT returned ${put.status}`);
  S.settingsSeedText = current.text;
  S.settingsRemoteVoiceV1 = { voiceId, remoteTs, record: voiceRecord, fileText: stagedText };
  return JSON.stringify({
    step: 'settings-seed-and-voice-v1',
    initialSync: { trigger: after.transport.lastTrigger, outcome: after.transport.lastOutcome, uploaded: after.transport.uploaded },
    priorSharedFileStatus: current.response.status,
    remoteFilePutStatus: put.status,
    itemCount: items.length,
    remoteVoiceKey: voiceItem.key,
    remoteVoice: voiceId,
    remoteTs,
    settingsSyncEnabled: p.getBoolPref(prefix + 'webdav.syncSettings'),
    positionSyncEnabled: p.getBoolPref(prefix + 'webdav.syncPositions'),
    autoUploadEnabled: p.getBoolPref(prefix + 'webdav.autoUploadSettings'),
  });
})();
