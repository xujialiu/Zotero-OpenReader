// Use only the case's authenticated loopback DAV fixture after the dedicated
// test endpoint's read-only preflight returned 401.
(async () => {
  const prefix = 'extensions.zotero.zotero-tts.';
  const p = Services.prefs;
  const S = Zotero.ZoteroTTSRun.state;
  const params = Zotero.ZoteroTTSRun.params;
  let out = { step: 'loopback-destination' };
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const trimSlash = (value) => String(value).replace(/\/+$/, '');
  const base = String(params.loopbackURL || '');
  const credentialsPath = String(params.credentialsFile || '');
  if (!/^http:\/\/127\.0\.0\.1:\d+\/dav\/?$/.test(base)) throw new Error('loopback URL must be a 127.0.0.1 DAV fixture');
  const repoRoot = trimSlash(params.root || '');
  if (!credentialsPath || (repoRoot && credentialsPath.startsWith(repoRoot + '/')) || credentialsPath.includes('/test/zotero-dev/')) {
    throw new Error('loopback credentials must come from an OS temp file outside the repository');
  }
  const credentials = JSON.parse(await IOUtils.readUTF8(credentialsPath));
  const username = String(credentials.username || '');
  const password = String(credentials.password || '');
  if (!username || !password) throw new Error('loopback credentials are not present in the private temp file');
  if (!S.isolate || !S.isolate.baseline || S.destinationMatched !== true) throw new Error('pre-install isolation snapshot is missing');
  if (S.testWebDAVStatus !== 401) throw new Error('dedicated endpoint refusal was not confirmed');

  for (const suffix of ['webdav.enabled', 'webdav.autoUploadSettings', 'webdav.syncPositions', 'webdav.syncSettings']) p.setBoolPref(prefix + suffix, false);
  p.setStringPref(prefix + 'webdav.url', base);
  p.setStringPref(prefix + 'webdav.username', username);
  p.setStringPref(prefix + 'webdav.password', password);
  const configuredURL = p.getStringPref(prefix + 'webdav.url');
  if (trimSlash(configuredURL) !== trimSlash(base)) throw new Error('loopback URL pref did not take effect');

  const diag = async (name) => JSON.parse(await Zotero.ZoteroTTS.diagnostics[name]());
  const [files, position, settings, upload] = await Promise.all([
    diag('settingsFiles'), diag('positionSync'), diag('settingsSync'), diag('settingsUpload'),
  ]);
  if (files.error || typeof files.url !== 'string' || trimSlash(files.url) !== trimSlash(base)) {
    throw new Error('effective WebDAV client did not confirm the loopback destination');
  }
  if (!Array.isArray(files.files) || files.files.length !== 0) throw new Error('loopback fixture was not empty at setup');
  if (position.folder !== false || position.transport?.running || settings.transport?.running || upload.autoUpload?.pending) {
    throw new Error('WebDAV did not remain suspended after the loopback destination check');
  }

  // Enabling the isolated folder is safe after its authenticated PROPFIND
  // succeeded; keep all three transports off until a case explicitly needs one.
  p.setBoolPref(prefix + 'webdav.enabled', true);
  await sleep(150);
  const after = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
  if (after.folder !== true) throw new Error('isolated WebDAV folder did not enable');
  S.loopbackFixture = { url: base, username, password, filesAtStart: files.files.length };
  out = {
    step: 'loopback-destination',
    effectiveDestinationMatched: true,
    authenticatedPropfindStatus: 207,
    serverFilesAtStart: files.files.length,
    webdavFolderEnabled: after.folder,
    positionSyncEnabled: after.enabled,
    settingsSyncEnabled: settings.enabled,
    settingsBackupEnabled: upload.autoUpload?.enabled ?? null,
    credentials: { usernameSet: true, usernameChars: username.length, passwordSet: true, passwordChars: password.length },
  };
  return JSON.stringify(out);
})();
