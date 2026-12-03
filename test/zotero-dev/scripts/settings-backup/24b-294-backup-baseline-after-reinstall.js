// Re-check the machine-backup baseline and let any install-time upload settle
// before the #294 adoption-triggered comparisons.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const deadline = Date.now() + 20000;
  let upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
  while (Date.now() < deadline) {
    upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    if (!upload.autoUpload?.pending) break;
    await sleep(250);
  }
  if (!upload.enabled || upload.folder !== true || upload.autoUpload?.pending) throw new Error('backup baseline did not settle after reinstall');
  const files = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsFiles());
  if (files.error || !Array.isArray(files.files)) throw new Error('server folder listing failed');
  const listed = files.files.some((file) => file.name === S.settingsCasesBaseline.machineFilename);
  if (!listed) throw new Error('the machine backup is not present');
  S.settings294Baseline = { uploads: upload.autoUpload.uploads, filename: S.settingsCasesBaseline.machineFilename };
  return JSON.stringify({ step: '294-backup-baseline-after-reinstall', backupEnabled: upload.enabled, pending: upload.autoUpload.pending, uploads: upload.autoUpload.uploads, lastOutcome: upload.autoUpload.lastOutcome, machineFileListed: listed, fileCount: files.files.length, speed: Services.prefs.getIntPref(prefix + 'readAloud.speedPercent'), volume: Services.prefs.getIntPref(prefix + 'readAloud.volume') });
})();
