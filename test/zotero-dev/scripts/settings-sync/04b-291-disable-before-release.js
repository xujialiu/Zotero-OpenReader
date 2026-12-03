// #291 primary check, single bounded run: the isolated folder starts one
// held GET, then is disabled and Global speed changed before that reply is
// released. A stale Document voice or a post-disable PUT fails the row.
(async () => {
  const admin = new URL(S.loopbackFixture.url).origin;
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const voiceKey = S.settingsCaseTarget?.voiceKey;
  const base = String(S.loopbackFixture?.url || '').replace(/\/+$/, '');
  if (!voiceKey || !base || p.getBoolPref(prefix + 'webdav.enabled')) throw new Error('folder-off settings baseline is required');
  if (p.getBoolPref(prefix + 'webdav.syncPositions') || p.getBoolPref(prefix + 'webdav.autoUploadSettings')) throw new Error('other WebDAV transports must remain off');
  const voiceBaseline = S.settingsCasesBaseline.documentVoices[voiceKey]?.value ?? null;
  const localVoiceBefore = Services.prefs.prefHasUserValue(prefix + voiceKey) ? Services.prefs.getStringPref(prefix + voiceKey) : null;
  if (localVoiceBefore !== voiceBaseline) throw new Error('local Document voice did not restore to its baseline');

  const remoteTs = Date.now() + 120000;
  const voiceId = 'system::osx/com.apple.voice.compact.en-IE.Moira';
  const record = { voice: { id: voiceId, lang: 'en' }, manual: true, ts: remoteTs };
  const item = { key: voiceKey, value: JSON.stringify(record), ts: remoteTs, by: 'peer-test' };
  const sharedName = 'zotero-tts-shared-settings.json';
  const fileText = JSON.stringify({ format: 'zotero-tts-shared-settings', version: 1, items: [item] });
  const stage = await fetch(admin + '/__admin/stage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: sharedName, text: fileText }), cache: 'no-store', redirect: 'error' });
  if (!stage.ok) throw new Error('peer settings file could not be staged');
  await stage.json();
  const hold = await fetch(admin + '/__admin/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: sharedName, mode: 'hold' }), cache: 'no-store', redirect: 'error' });
  if (!hold.ok) throw new Error('held GET could not be armed');
  await hold.json();

  // Enable settings sync while the folder is still off, then enable the
  // isolated folder to start one request under the new generation.
  p.setBoolPref(prefix + 'webdav.syncSettings', true);
  await sleep(80);
  p.setBoolPref(prefix + 'webdav.enabled', true);
  const deadline = Date.now() + 6000;
  let settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  let stats = null;
  while (Date.now() < deadline) {
    settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    stats = await (await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' })).json();
    if (settings.transport?.running && stats.pendingGets?.length) break;
    await sleep(80);
  }
  const held = stats?.requests?.filter((row) => row.name === sharedName && row.status === 'held').at(-1) ?? null;
  if (!settings.transport?.running || !held) throw new Error('folder-on did not start the held settings GET');

  const disabledAt = Date.now();
  p.setBoolPref(prefix + 'webdav.enabled', false);
  p.setIntPref(prefix + 'readAloud.speedPercent', 125);
  const release = await fetch(admin + '/__admin/release', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: held.id }), cache: 'no-store', redirect: 'error' });
  const releaseResult = await release.json();
  const settledBy = Date.now() + 8000;
  while (Date.now() < settledBy) {
    settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!settings.transport?.running) break;
    await sleep(100);
  }
  settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  const localVoiceAfter = Services.prefs.prefHasUserValue(prefix + voiceKey) ? Services.prefs.getStringPref(prefix + voiceKey) : null;
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const remoteResponse = await fetch(base + '/' + sharedName, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  const remoteText = remoteResponse.status === 200 ? await remoteResponse.text() : null;
  const remote = remoteText ? JSON.parse(remoteText) : null;
  let remoteVoice = null, remoteSpeed = null;
  for (const entry of remote?.items ?? []) {
    if (entry.key === voiceKey) { try { const v = JSON.parse(entry.value); remoteVoice = v.voice?.id ?? null; } catch {} }
    if (entry.key === 'readAloud.speedPercent') remoteSpeed = entry.value;
  }
  const finalStats = await (await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' })).json();
  const postDisablePuts = finalStats.requests.filter((row) => row.method === 'PUT' && row.name === sharedName && row.startedAt >= disabledAt).length;
  const result = {
    step: '291-disable-before-release',
    heldRequestId: held.id,
    heldStatusAtDisable: held.status,
    folderDisabledBeforeRelease: !p.getBoolPref(prefix + 'webdav.enabled'),
    speedBefore: S.settingsCasesBaseline.prefs['readAloud.speedPercent'].value,
    speedAfter: p.getIntPref(prefix + 'readAloud.speedPercent'),
    releaseResult: releaseResult.released,
    localVoiceBefore: JSON.parse(localVoiceBefore || 'null')?.voice?.id ?? null,
    localVoiceAfter: JSON.parse(localVoiceAfter || 'null')?.voice?.id ?? null,
    localVoiceUnchanged: localVoiceAfter === localVoiceBefore,
    remoteFileStatus: remoteResponse.status,
    remoteVoice,
    remoteSpeed,
    postDisableSharedPuts: postDisablePuts,
    transport: { running: settings.transport?.running, lastOutcome: settings.transport?.lastOutcome, adopted: settings.transport?.adopted, uploaded: settings.transport?.uploaded },
  };
  S.settings291FirstHalf = result;
  return JSON.stringify(result);
})();
