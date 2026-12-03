// #291 generation check: a first peer reply is held, the folder is disabled
// and re-enabled while it is pending, then the stale reply is released while
// the new run's reply is held. Only the new voice may apply.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const name = 'zotero-tts-shared-settings.json';
  const voiceKey = S.settingsCaseTarget.voiceKey;
  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const admin = new URL(S.loopbackFixture.url).origin;
  const stats = async () => await (await fetch(admin + '/__stats', { cache: 'no-store', redirect: 'error' })).json();
  const post = async (path, value) => {
    const response = await fetch(admin + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value), cache: 'no-store', redirect: 'error' });
    if (!response.ok) throw new Error(`loopback admin ${path} returned ${response.status}`);
    return await response.json();
  };
  const readVoice = () => {
    const full = prefix + voiceKey;
    if (!Services.prefs.prefHasUserValue(full)) return null;
    try { const record = JSON.parse(Services.prefs.getStringPref(full)); return record?.voice?.id ?? null; } catch { return null; }
  };
  const voiceBefore = readVoice();
  if (!voiceBefore?.startsWith('system::')) throw new Error('baseline Document voice is not a local System voice');
  if (S.settings291FirstHalf?.localVoiceUnchanged !== true || S.settings291FirstHalf.postDisableSharedPuts !== 0) throw new Error('first #291 half did not pass its disable assertions');
  if (p.getBoolPref(prefix + 'webdav.enabled')) throw new Error('second generation check must start with folder off');
  if (p.getBoolPref(prefix + 'webdav.syncPositions') || p.getBoolPref(prefix + 'webdav.autoUploadSettings')) throw new Error('other WebDAV transports must stay off');
  if ((await stats()).pendingGets?.length) throw new Error('a stale held GET remains before the second generation check');

  // Remove the prior disabled-run speed edit and its unseeded local stamp;
  // the second half isolates generation handling and a remote-only new voice.
  p.setBoolPref(prefix + 'webdav.syncSettings', false);
  p.setIntPref(prefix + 'readAloud.speedPercent', S.settingsCasesBaseline.prefs['readAloud.speedPercent'].value);
  const syncState = S.isolate.baseline['webdav.syncState'];
  if (syncState?.user) Services.prefs.setStringPref(prefix + 'webdav.syncState', String(syncState.value ?? ''));
  else if (Services.prefs.prefHasUserValue(prefix + 'webdav.syncState')) Services.prefs.clearUserPref(prefix + 'webdav.syncState');

  const ts1 = Date.now() + 120000;
  const ts2 = ts1 + 1000;
  const voice1 = 'system::osx/com.apple.voice.compact.en-IE.Moira';
  const voice2 = 'system::osx/com.apple.voice.compact.en-US.Samantha';
  const textFor = (voiceId, ts) => JSON.stringify({ format: 'zotero-tts-shared-settings', version: 1, items: [{ key: voiceKey, value: JSON.stringify({ voice: { id: voiceId, lang: 'en' }, manual: true, ts }), ts, by: 'peer-test' }] });
  await post('/__admin/stage', { name, text: textFor(voice1, ts1) });

  // Enable the folder while Settings sync is off, then arm the first held GET.
  p.setBoolPref(prefix + 'webdav.enabled', true);
  await sleep(100);
  await post('/__admin/control', { name, mode: 'hold' });
  p.setBoolPref(prefix + 'webdav.syncSettings', true);
  const firstBy = Date.now() + 7000;
  let current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  let server = await stats();
  while (Date.now() < firstBy) {
    current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    server = await stats();
    if (current.transport?.running && server.pendingGets?.length) break;
    await sleep(80);
  }
  const firstHeld = server.requests.filter((row) => row.name === name && row.status === 'held').at(-1);
  if (!current.transport?.running || !firstHeld) throw new Error('first generation GET did not hold');

  p.setBoolPref(prefix + 'webdav.enabled', false);
  await post('/__admin/stage', { name, text: textFor(voice2, ts2) });
  await post('/__admin/control', { name, mode: 'hold' });
  const reenabledAt = Date.now();
  p.setBoolPref(prefix + 'webdav.enabled', true);

  // Release the old request only after Enable has opened a new generation.
  const releasedFirst = await post('/__admin/release', { id: firstHeld.id });
  const secondBy = Date.now() + 8000;
  let secondHeld = null;
  server = await stats();
  while (Date.now() < secondBy) {
    current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    server = await stats();
    secondHeld = server.requests.filter((row) => row.name === name && row.status === 'held' && row.id !== firstHeld.id).at(-1) ?? null;
    if (secondHeld && current.transport?.running) break;
    await sleep(100);
  }
  if (!secondHeld) throw new Error('re-enabled folder did not start the new generation GET');
  const voiceBeforeNewReply = readVoice();

  const releasedSecond = await post('/__admin/release', { id: secondHeld.id });
  const settledBy = Date.now() + 10000;
  while (Date.now() < settledBy) {
    current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!current.transport?.running) break;
    await sleep(100);
  }
  current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  const voiceAfter = readVoice();
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const remoteResponse = await fetch(base + '/' + name, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  const remote = remoteResponse.status === 200 ? JSON.parse(await remoteResponse.text()) : null;
  let remoteVoice = null;
  for (const item of remote?.items ?? []) if (item.key === voiceKey) { try { remoteVoice = JSON.parse(item.value).voice?.id ?? null; } catch {} }
  server = await stats();
  const putAfterReenable = server.requests.filter((row) => row.method === 'PUT' && row.name === name && row.startedAt >= reenabledAt).length;
  const requestTrace = server.requests.filter((row) => row.name === name && row.startedAt >= firstHeld.startedAt).map((row) => ({ id: row.id, method: row.method, status: row.status, bytes: row.bytes ?? null, deltaMs: row.startedAt - firstHeld.startedAt }));
  const result = {
    step: '291-disable-reenable-held',
    firstHeldRequest: { id: firstHeld.id, statusBeforeDisable: firstHeld.status },
    releasedFirst: releasedFirst.released,
    secondHeldRequest: { id: secondHeld.id, status: secondHeld.status },
    localVoiceBeforeNewReply: voiceBeforeNewReply,
    staleReplyDiscarded: voiceBeforeNewReply === voiceBefore,
    releasedSecond: releasedSecond.released,
    localVoiceBefore: voiceBefore,
    localVoiceAfter: voiceAfter,
    newReplyApplied: voiceAfter === voice2,
    remoteFileStatus: remoteResponse.status,
    remoteVoiceAfter: remoteVoice,
    postReenableSharedPuts: putAfterReenable,
    requestTrace,
    transport: { running: current.transport?.running, lastTrigger: current.transport?.lastTrigger, lastOutcome: current.transport?.lastOutcome, adopted: current.transport?.adopted, pushed: current.transport?.pushed, uploaded: current.transport?.uploaded, applied: current.transport?.lastApplied?.applied ?? null },
  };
  S.settings291SecondHalf = result;
  return JSON.stringify(result);
})();
