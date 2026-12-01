// Issue #281, replacements case item 15: with the Exact row ID → 識別子
// (Match case on), Exact matching must find ID after a halfwidth voicing mark.
// Preview-only, -1 reader: no document is touched. Snapshot + restore in the
// same script. Expected: ﾀｸﾞID → ﾀｸﾞ識別子, ﾏｯﾌﾟID → ﾏｯﾌﾟ識別子,
// controls タグID → タグ識別子 and xID → xID. Executed 2026-12-01 on
// 1.17.6-beta (bundle 1e424532dfbd…): all four speech values PASS.
(async () => {
  const out = { item: 'replacements-15-issue281', status: 'FAIL' };
  const prefs = Services.prefs;
  const key = 'extensions.zotero.zotero-tts.readAloud.replacements';
  if (prefs.getPrefType(key) !== 32) throw new Error('global replacements pref is not a string');
  const before = { value: prefs.getStringPref(key), user: prefs.prefHasUserValue(key) };
  const restore = () => {
    if (before.user) prefs.setStringPref(key, before.value);
    else if (prefs.prefHasUserValue(key)) prefs.clearUserPref(key);
  };
  try {
    const sync = JSON.parse(await Zotero.ZoteroTTS.diagnostics.positionSync());
    if (sync.folder !== false) throw new Error('WebDAV folder must be isolated before this check');
    prefs.setStringPref(key, JSON.stringify([{ text: 'ID', readAs: '識別子', mode: 'exact', matchCase: true }]));
    const cases = [
      { input: 'ﾀｸﾞID', expected: 'ﾀｸﾞ識別子' },
      { input: 'ﾏｯﾌﾟID', expected: 'ﾏｯﾌﾟ識別子' },
      { input: 'タグID', expected: 'タグ識別子' },
      { input: 'xID', expected: 'xID' },
    ];
    out.previews = [];
    for (const item of cases) {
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
        userValueRestored: prefs.prefHasUserValue(key) === before.user,
      };
    } catch (error) { out.cleanupError = String(error?.message ?? error); }
  }
  if (out.cleanup?.valueRestored !== true || out.cleanup?.userValueRestored !== true || out.restoreError) out.status = 'FAIL';
  return JSON.stringify(out, null, 1);
})()
