// Turn off only the WebDAV folder switch, settle pending writes, and confirm
// the muted/no-paid-provider setup before the candidate is installed.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.baseline) throw new Error('pre-install baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const pending = async () => {
    const position = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    const upload = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsUpload());
    const settings = JSON.parse(await Zotero.ZoteroTTS.diagnostics.settingsSync());
    return {
      positionBusy: !!position.transport?.running || !!position.shared?.transport?.running,
      uploadBusy: !!upload.autoUpload?.pending,
      settingsBusy: !!settings.transport?.running,
      positionDiag: position,
    };
  };
  let transport = await pending();
  const deadline = Date.now() + 15000;
  while ((transport.positionBusy || transport.uploadBusy || transport.settingsBusy) && Date.now() < deadline) {
    await sleep(250);
    transport = await pending();
  }
  if (transport.positionBusy || transport.uploadBusy || transport.settingsBusy) throw new Error('pending sync or backup work did not settle');
  if (Services.prefs.getBoolPref(P + 'webdav.enabled', false)) {
    Zotero.Prefs.set('zotero-tts.webdav.enabled', false);
  }
  const folder = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync()).folder;
  if (folder !== false) throw new Error('WebDAV folder isolation did not read back false');
  if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('plugin volume is not muted');
  if (!Services.prefs.getBoolPref(P + 'system.enabled', false)
      || Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
      || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) {
    throw new Error('System or metered-provider switch differs from READY');
  }
  const host = Zotero.getMainWindow();
  if (host.windowState !== 2) host.minimize();
  return JSON.stringify({
    folder: false,
    pending: { position: transport.positionBusy, upload: transport.uploadBusy, settings: transport.settingsBusy },
    volume: 0,
    systemEnabled: true,
    standardEnabled: false,
    premiumEnabled: false,
    windowState: host.windowState,
  });
})()
