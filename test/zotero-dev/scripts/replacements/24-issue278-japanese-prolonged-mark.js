// Issue #278, item 14: an exact `ID` replacement must also match before a
// Japanese prolonged sound mark, while leaving the Latin control unchanged.
// The global list is snapshotted privately and restored in this same script.
(async () => {
  const out = { item: 'replacements-14-issue278', status: 'FAIL' };
  const prefs = Services.prefs;
  const P = 'extensions.zotero.zotero-tts.';
  const key = P + 'readAloud.replacements';
  const type = prefs.getPrefType(key);
  if (type !== 32) throw new Error('global replacements pref is not a string');
  const before = {
    value: prefs.getStringPref(key),
    hasUserValue: prefs.prefHasUserValue(key),
  };
  const restore = () => {
    if (before.hasUserValue) prefs.setStringPref(key, before.value);
    else if (prefs.prefHasUserValue(key)) prefs.clearUserPref(key);
  };
  try {
    const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    if (sync.folder !== false) throw new Error('WebDAV folder must be isolated before this check');
    const row = { text: 'ID', readAs: '識別子', mode: 'exact', matchCase: true };
    prefs.setStringPref(key, JSON.stringify([row]));
    const cases = [
      { input: 'ユーザーID', expected: 'ユーザー識別子' },
      { input: 'ユーザID', expected: 'ユーザ識別子' },
      { input: 'xID', expected: 'xID' },
    ];
    out.previews = [];
    for (const item of cases) {
      // -1 deliberately supplies no reader, so this probe observes only the
      // temporary global row and cannot read or affect a document's rows.
      const preview = JSON.parse(await Zotero.ZoteroTTS.diagnostics.replacementsPreview(item.input, -1));
      out.previews.push({ input: item.input, speech: preview.speech, expected: item.expected, ms: preview.ms });
    }
    out.status = out.previews.every((p) => p.speech === p.expected) ? 'PASS' : 'FAIL';
  } catch (error) {
    out.error = String(error?.message ?? error);
  } finally {
    try { restore(); } catch (error) { out.restoreError = String(error?.message ?? error); }
    try {
      out.cleanup = {
        valueRestored: prefs.getStringPref(key) === before.value,
        userValueRestored: prefs.prefHasUserValue(key) === before.hasUserValue,
      };
    } catch (error) { out.cleanupError = String(error?.message ?? error); }
  }
  if (out.cleanup?.valueRestored !== true || out.cleanup?.userValueRestored !== true || out.restoreError) out.status = 'FAIL';
  return JSON.stringify(out, null, 1);
})()
