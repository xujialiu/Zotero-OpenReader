// Configure only the loopback Kokoro fixture and set memory after the free
// voice is present in the plugin's catalog. No synthesis request is made.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.baseline) throw new Error('pre-install baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const baseURL = Zotero.ZoteroTTSRun.params.fakeBaseURL;
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(String(baseURL))) throw new Error('fake provider must be loopback-only');
  if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('fixture volume must remain muted');
  if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
      || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) throw new Error('paid tiers must remain disabled');
  Services.prefs.setBoolPref(P + 'local.enabled', true);
  Services.prefs.setStringPref(P + 'local.engine', 'kokoro');
  Services.prefs.setStringPref(P + 'local.baseURL', baseURL);
  Services.prefs.setStringPref(P + 'local.voice', 'af_bella');
  Services.prefs.setStringPref(P + 'local.headers', '');
  const voiceID = 'local::af_bella';
  Services.prefs.setStringPref(P + 'readAloud.defaultVoice', JSON.stringify({ id: voiceID, lang: 'en' }));
  const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.defaultVoice());
  const listed = (report.rows ?? []).find(row => row.id === voiceID) ?? null;
  if (!listed) throw new Error('loopback Kokoro voice did not appear as the selected default in the plugin catalog');
  Services.prefs.setStringPref(P + 'readAloud.memory', voiceID);
  return JSON.stringify({
    localEnabled: true,
    engine: 'kokoro',
    baseURL: '127.0.0.1 loopback',
    localHeaders: 'cleared for loopback only',
    voiceListed: true,
    voiceID,
    listedTier: listed.tier,
    listedLocale: listed.locale,
    memorySetAfterListing: true,
    volume: 0,
    systemEnabled: Services.prefs.getBoolPref(P + 'system.enabled', false),
    paidTiersEnabled: Services.prefs.getBoolPref(P + 'zotero-standard.enabled', false)
      || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', false),
  });
})()
