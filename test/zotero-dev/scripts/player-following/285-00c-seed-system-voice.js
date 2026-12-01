// Seed only the available, offline System Albert voice before any Player opens.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.issue285;
  if (!S?.prefs) throw new Error('baseline snapshot missing');
  const P = 'extensions.zotero.zotero-tts.';
  if (Services.prefs.getIntPref(P + 'readAloud.volume') !== 0) throw new Error('volume is not muted');
  if (!Services.prefs.getBoolPref(P + 'system.enabled')) throw new Error('System provider is disabled');
  if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled') || Services.prefs.getBoolPref(P + 'zotero-premium.enabled')) throw new Error('metered Zotero voices are enabled');
  let voice = null;
  for (const candidate of S.systemVoiceList ?? []) {
    if (candidate?.name === 'Albert' && candidate?.lang === 'en-US') { voice = candidate; break; }
  }
  if (!voice?.id) throw new Error('listed offline System Albert en-US voice is unavailable');
  const id = 'system::' + voice.id;
  const memory = JSON.stringify({ voice: { id, lang: voice.lang } });
  Services.prefs.setStringPref(P + 'readAloud.memory', memory);
  const readBack = Services.prefs.getStringPref(P + 'readAloud.memory');
  if (readBack !== memory) throw new Error('System voice memory did not read back exactly');
  S.safeMemoryDuring = { value: memory, userBefore: S.prefs[P + 'readAloud.memory'].user };
  return JSON.stringify({ selectedVoice: voice.name, lang: voice.lang, providerQualified: id.includes('::'),
    memoryReadBack: readBack === memory, volume: Services.prefs.getIntPref(P + 'readAloud.volume'),
    meteredTiersOff: !Services.prefs.getBoolPref(P + 'zotero-standard.enabled') && !Services.prefs.getBoolPref(P + 'zotero-premium.enabled') });
})()
