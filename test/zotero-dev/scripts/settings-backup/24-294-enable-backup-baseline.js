// Enable the local server backup and wait for its initial machine snapshot to
// settle before testing adoption-triggered uploads in #294.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  if (!S.settingsCasesBaseline?.machineFilename || !S.loopbackFixture) throw new Error('settings backup baseline is missing');
  const before = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  if (before.folder !== true || before.enabled !== false) throw new Error('expected loopback folder on and backup switch off');
  const countBefore = before.autoUpload?.uploads ?? 0;
  p.setBoolPref(prefix + 'webdav.autoUploadSettings', true);
  const deadline = Date.now() + 25000;
  let current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  while (Date.now() < deadline) {
    current = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (!current.autoUpload?.pending && current.autoUpload?.uploads > countBefore && current.autoUpload?.lastOutcome === 'ok') break;
    await sleep(250);
  }
  if (current.autoUpload?.pending || current.autoUpload?.uploads <= countBefore || current.autoUpload?.lastOutcome !== 'ok') {
    throw new Error('baseline machine backup upload did not settle');
  }
  const files = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsFiles());
  if (files.error || !Array.isArray(files.files)) throw new Error('machine backup file listing failed');
  const listed = files.files.some((file) => file.name === S.settingsCasesBaseline.machineFilename);
  if (!listed) throw new Error('the machine backup is absent after its baseline upload');
  S.settings294Baseline = { uploads: current.autoUpload.uploads, filename: S.settingsCasesBaseline.machineFilename };
  return JSON.stringify({
    step: '294-backup-baseline',
    backupSwitchEnabled: current.enabled,
    uploadsBefore: countBefore,
    uploadsAfter: current.autoUpload.uploads,
    pending: current.autoUpload.pending,
    lastOutcome: current.autoUpload.lastOutcome,
    machineFileListed: listed,
    settingsFilesCount: files.files.length,
  });
})();
