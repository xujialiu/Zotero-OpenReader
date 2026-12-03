// Stage only a newer Document voice, trigger the real reader-open settings
// sync, and verify the local record before its machine backup timer fires.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const f = S.fixture;
  const key = S.settingsCaseTarget?.voiceKey;
  const attachment = f?.itemID ? Zotero.Items.get(f.itemID) : null;
  const win = Zotero.getMainWindow();
  if (!attachment || attachment.key !== f.key || !key || !S.settings294Baseline) throw new Error('settled EPUB or backup baseline is missing');
  const voiceId = 'system::osx/com.apple.voice.compact.en-IE.Moira';
  if (!Services.prefs.getBoolPref(prefix + 'webdav.syncSettings') || !Services.prefs.getBoolPref(prefix + 'webdav.autoUploadSettings')) throw new Error('settings sync and backup must be enabled');

  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const authBytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of authBytes) binary += String.fromCharCode(byte);
  const auth = 'Basic ' + btoa(binary);
  const sharedURL = base + '/zotero-tts-shared-settings.json';
  const beforeFile = await fetch(sharedURL, { headers: { Authorization: auth }, cache: 'no-store', redirect: 'error' });
  if (beforeFile.status !== 200) throw new Error(`shared settings GET returned ${beforeFile.status}`);
  const file = JSON.parse(await beforeFile.text());
  const remoteTs = Date.now() + 120000;
  const record = { voice: { id: voiceId, lang: 'en' }, manual: true, ts: remoteTs };
  const voiceItem = { key, value: JSON.stringify(record), ts: remoteTs, by: 'peer-test' };
  const items = file.items.filter((entry) => entry.key !== key).concat([voiceItem]).sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const text = JSON.stringify({ format: file.format, version: file.version, items });
  const staged = await fetch(sharedURL, { method: 'PUT', headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: text, cache: 'no-store', redirect: 'error' });
  if (staged.status !== 201 && staged.status !== 204) throw new Error(`remote Document voice PUT returned ${staged.status}`);
  S.settings294Voice = { key, voiceId, remoteTs, record };
  const uploadBefore = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload()).autoUpload;

  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await sleep(350);
  win.focus();
  const reader = await Zotero.Reader.open(attachment.id);
  const readyBy = Date.now() + 24000;
  let manager = null;
  while (Date.now() < readyBy) {
    manager = reader?._internalReader?._readAloudManager ?? null;
    if (manager) break;
    await sleep(700);
  }
  if (!manager) throw new Error('settings fixture reader did not initialize');
  f.tabID = reader.tabID;
  S.fixture = f;
  const syncBy = Date.now() + 15000;
  let sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
  while (Date.now() < syncBy) {
    sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    if (!sync.transport?.running && sync.transport?.lastTrigger === 'reader-open') break;
    await sleep(100);
  }
  const full = prefix + key;
  const localText = Services.prefs.prefHasUserValue(full) ? Services.prefs.getStringPref(full) : null;
  let localRecord = null;
  try { localRecord = localText ? JSON.parse(localText) : null; } catch {}
  const uploadAfter = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload()).autoUpload;
  if (win.Zotero_Tabs._tabs.some((tab) => tab.id === reader.tabID)) win.Zotero_Tabs.close(reader.tabID);
  await sleep(700);
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  S.settings294VoiceUploadBefore = uploadBefore?.uploads ?? null;
  S.settings294VoiceUploadExpected = (uploadBefore?.uploads ?? 0) + 1;
  return JSON.stringify({
    step: '294-remote-document-voice-adoption',
    stagedStatus: staged.status,
    trigger: sync.transport?.lastTrigger,
    outcome: sync.transport?.lastOutcome,
    adopted: sync.transport?.adopted,
    lastAppliedKeys: sync.transport?.lastApplied?.applied ?? null,
    localVoiceId: localRecord?.voice?.id ?? null,
    localVoiceTs: localRecord?.ts ?? null,
    incomingVoiceTs: remoteTs,
    localStampMatchesIncoming: localRecord?.ts === remoteTs,
    autoUploadBefore: uploadBefore?.uploads ?? null,
    autoUploadAfterAdoption: uploadAfter?.uploads ?? null,
    autoUploadPendingAfterAdoption: uploadAfter?.pending ?? null,
    volume: Services.prefs.getIntPref(prefix + 'readAloud.volume'),
  });
})();
