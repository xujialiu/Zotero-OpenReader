// Restore #287/#288 preferences and remove the fixture after its live Player
// check, so later cases start with ordinary replacement settings.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.baseline || !S?.fixture) throw new Error('six-fix Replacements state is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const saved = S.baseline.prefs;
  const full = key => P + key;
  let closedSession = false;
  const write = (key, value) => {
    const name = full(key);
    if (!value.userValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (value.type === 32) Services.prefs.setStringPref(name, value.value);
    else if (value.type === 64) Services.prefs.setIntPref(name, value.value);
    else if (value.type === 128) Services.prefs.setBoolPref(name, value.value);
  };
  const reader = (Zotero.Reader?._readers ?? []).find(entry => entry.itemID === S.fixture.itemID);
  if (reader?._internalReader?._readAloudManager?.active || reader?._internalReader?._state?.readAloudState?.popupOpen) {
    reader._internalReader.toggleReadAloudPopup(false);
    closedSession = true;
  }
  if (reader) {
    const closed = reader.close?.();
    if (closed?.then) await closed;
  }
  const end = Date.now() + 7000;
  while (Date.now() < end && (Zotero.Reader?._readers ?? []).some(entry => entry.itemID === S.fixture.itemID)) {
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  const docReplacement = full('documentReplacements.user/' + S.fixture.key);
  const docVoice = full('documentVoices.user/' + S.fixture.key);
  if (Services.prefs.prefHasUserValue(docReplacement)) Services.prefs.clearUserPref(docReplacement);
  if (Services.prefs.prefHasUserValue(docVoice)) Services.prefs.clearUserPref(docVoice);
  write('readAloud.replacements', saved['readAloud.replacements']);
  write('documentReplacementsChanged', saved['documentReplacementsChanged']);
  write('documentVoiceChanged', saved['documentVoiceChanged']);
  const item = Zotero.Items.get(S.fixture.itemID);
  if (item?.eraseTx) await item.eraseTx();
  S.items = (S.items ?? []).filter(id => id !== S.fixture.itemID);
  const globalRaw = Services.prefs.getStringPref(full('readAloud.replacements'), '[]');
  const global = JSON.parse(globalRaw);
  const positions = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
  const pulseName = full('documentReplacementsChanged');
  const voicePulseName = full('documentVoiceChanged');
  const pulseRestored = Services.prefs.getStringPref(pulseName, '') === saved['documentReplacementsChanged'].value
    && Services.prefs.prefHasUserValue(pulseName) === saved['documentReplacementsChanged'].userValue;
  const voicePulseRestored = Services.prefs.getStringPref(voicePulseName, '') === saved['documentVoiceChanged'].value
    && Services.prefs.prefHasUserValue(voicePulseName) === saved['documentVoiceChanged'].userValue;
  const remainingReader = (Zotero.Reader?._readers ?? []).some(entry => entry.itemID === S.fixture.itemID);
  const host = Zotero.getMainWindow();
  if (host.windowState !== 2) host.minimize();
  return JSON.stringify({
    fixtureGone: !Zotero.Items.get(S.fixture.itemID),
    readerClosed: !remainingReader,
    globalRowsRestored: globalRaw === saved['readAloud.replacements'].value
      && Services.prefs.prefHasUserValue(full('readAloud.replacements')) === saved['readAloud.replacements'].userValue,
    replacementPulseRestored: pulseRestored,
    documentVoicePulseRestored: voicePulseRestored,
    closedSession,
    documentReplacementGone: !Services.prefs.prefHasUserValue(docReplacement),
    documentVoiceGone: !Services.prefs.prefHasUserValue(docVoice),
    positionRows: positions.database?.rows ?? null,
    windowState: host.windowState,
  });
})()
