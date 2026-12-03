// Snapshot voice preferences and point every new reader at a local, free
// System voice before any player or Read Aloud session can open.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const prefs = Services.prefs;
  const read = (key) => {
    const name = prefix + key;
    const type = prefs.getPrefType(name);
    let value = null;
    try {
      if (type === prefs.PREF_STRING) value = prefs.getStringPref(name);
      else if (type === prefs.PREF_INT) value = prefs.getIntPref(name);
      else if (type === prefs.PREF_BOOL) value = prefs.getBoolPref(name);
    } catch {}
    return { type, user: prefs.prefHasUserValue(name), value };
  };
  if (!S.voicePrefsBaseline) {
    S.voicePrefsBaseline = {
      memory: read('readAloud.memory'),
      defaultVoice: read('readAloud.defaultVoice'),
    };
  }
  const diag = JSON.parse(await Zotero.ZoteroTTS.diagnostics.systemProvider());
  if (!diag.enabled || !Array.isArray(diag.voices) || !diag.voices.length) throw new Error('local System voices are not available');
  let voice = null;
  for (const row of diag.voices) {
    if (/\.Daniel$/i.test(row.id)) { voice = row; break; }
  }
  if (!voice) throw new Error('no listed Daniel System voice is available');
  const choice = { id: 'system::' + voice.id, lang: 'en' };
  const serialized = JSON.stringify(choice);
  prefs.setStringPref(prefix + 'readAloud.defaultVoice', serialized);
  prefs.setStringPref(prefix + 'readAloud.memory', JSON.stringify({ voice: choice }));
  const defaultNow = prefs.getStringPref(prefix + 'readAloud.defaultVoice');
  const memoryNow = JSON.parse(prefs.getStringPref(prefix + 'readAloud.memory'));
  if (defaultNow !== serialized || memoryNow?.voice?.id !== choice.id || memoryNow?.voice?.lang !== choice.lang) {
    throw new Error('free System voice memory did not stick');
  }
  S.freeSystemVoice = choice;
  return JSON.stringify({
    step: 'safe-system-voice',
    enabled: diag.enabled,
    platform: diag.platform,
    listedVoices: diag.voices.length,
    voiceId: choice.id,
    volume: prefs.getIntPref(prefix + 'readAloud.volume'),
    defaultVoiceSet: true,
    memorySet: true,
    originalMemoryHadUserValue: S.voicePrefsBaseline.memory.user,
    originalDefaultVoiceHadUserValue: S.voicePrefsBaseline.defaultVoice.user,
  });
})();
