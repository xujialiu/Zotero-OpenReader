// Read-only audit: show which dynamic document-voice keys survived cleanup,
// compared only to the snapshot and the generated fixture keys.
(async () => {
  const S = Zotero.ZoteroTTSRun.state;
  const prefix = 'extensions.zotero.zotero-tts.';
  const current = Services.prefs.getChildList(prefix + 'documentVoices.').map((name) => name.slice(prefix.length));
  const baseline = Object.keys(S.settingsCasesBaseline?.documentVoices ?? {});
  const testKeys = [S.fixture?.key, S.pdf?.key, S.pdfFallback?.key, 'NJGU4TBS', 'XXY49VM3'].filter(Boolean).map((key) => 'documentVoices.user/' + key);
  return JSON.stringify({ current, snapshotCount: baseline.length, snapshotKeys: baseline, generatedKeys: testKeys, currentKeysInSnapshot: current.every((key) => baseline.includes(key)), generatedKeysAbsent: testKeys.every((key) => !current.includes(key)) });
})();
