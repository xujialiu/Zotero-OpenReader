// Wait for the backup scheduled by remote Document voice adoption, then read
// only that record's fields from the machine file on loopback.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const name = S.settings294Baseline?.filename;
  const target = S.settings294Voice;
  if (!name || !target) throw new Error('Document voice backup target is missing');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + 25000;
  let upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  while (Date.now() < deadline) {
    upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (upload.autoUpload?.uploads > (S.settings294VoiceUploadBefore ?? 0) && !upload.autoUpload?.pending && upload.autoUpload?.lastOutcome === 'ok') break;
    await sleep(250);
  }
  if (upload.autoUpload?.uploads <= (S.settings294VoiceUploadBefore ?? 0) || upload.autoUpload?.pending || upload.autoUpload?.lastOutcome !== 'ok') {
    throw new Error('backup upload did not follow Document voice adoption');
  }
  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const bytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch(base + '/' + name, { headers: { Authorization: 'Basic ' + btoa(binary) }, cache: 'no-store', redirect: 'error' });
  if (response.status !== 200) throw new Error(`machine backup GET returned ${response.status}`);
  const backup = JSON.parse(await response.text());
  const raw = backup.settings?.[target.key] ?? null;
  let record = null;
  try { record = raw ? JSON.parse(raw) : null; } catch {}
  return JSON.stringify({
    step: '294-voice-in-machine-backup',
    backupStatus: response.status,
    uploadsBefore: S.settings294VoiceUploadBefore,
    uploadsAfter: upload.autoUpload.uploads,
    pending: upload.autoUpload.pending,
    backupVoiceId: record?.voice?.id ?? null,
    backupVoiceTs: record?.ts ?? null,
    incomingVoiceTs: target.remoteTs,
    voiceStampPreserved: record?.ts === target.remoteTs && record?.voice?.id === target.voiceId,
  });
})();
