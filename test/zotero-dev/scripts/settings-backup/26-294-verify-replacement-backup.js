// Wait for the machine backup scheduled by remote replacements adoption and
// inspect only the two generated document records.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const voice = S.settings294Voice;
  const replacement = S.settings294Replacement;
  const filename = S.settings294Baseline?.filename;
  if (!voice || !replacement || !filename) throw new Error('remote document settings or machine backup baseline is missing');
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + 25000;
  let upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  while (Date.now() < deadline) {
    upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (upload.autoUpload?.uploads > (S.settings294ReplacementUploadBefore ?? 0) && !upload.autoUpload?.pending && upload.autoUpload?.lastOutcome === 'ok') break;
    await sleep(250);
  }
  if (upload.autoUpload?.uploads <= (S.settings294ReplacementUploadBefore ?? 0) || upload.autoUpload?.pending || upload.autoUpload?.lastOutcome !== 'ok') {
    throw new Error('backup upload did not follow Document replacements adoption');
  }
  const base = String(S.loopbackFixture.url).replace(/\/+$/, '');
  const bytes = new TextEncoder().encode(`${S.loopbackFixture.username}:${S.loopbackFixture.password}`);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const response = await fetch(base + '/' + filename, { headers: { Authorization: 'Basic ' + btoa(binary) }, cache: 'no-store', redirect: 'error' });
  if (response.status !== 200) throw new Error(`machine backup GET returned ${response.status}`);
  const backup = JSON.parse(await response.text());
  const settings = backup.settings ?? {};
  let voiceRecord = null, replacementRecord = null;
  try { voiceRecord = settings[voice.key] ? JSON.parse(settings[voice.key]) : null; } catch {}
  try { replacementRecord = settings[replacement.key] ? JSON.parse(settings[replacement.key]) : null; } catch {}
  return JSON.stringify({
    step: '294-document-settings-in-machine-backup',
    backupStatus: response.status,
    uploadsBefore: S.settings294ReplacementUploadBefore,
    uploadsAfter: upload.autoUpload.uploads,
    pending: upload.autoUpload.pending,
    voiceId: voiceRecord?.voice?.id ?? null,
    voiceTs: voiceRecord?.ts ?? null,
    voiceTsMatchesIncoming: voiceRecord?.ts === voice.remoteTs,
    replacementRows: replacementRecord?.rows ?? null,
    replacementTs: replacementRecord?.ts ?? null,
    replacementTsMatchesIncoming: replacementRecord?.ts === replacement.remoteTs,
  });
})();
