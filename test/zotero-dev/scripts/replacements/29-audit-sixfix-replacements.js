// Verify the real list-dialog save after the Unicode and regex row edits.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.fixture || !S?.modal) throw new Error('six-fix Replacements state is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const globalPref = P + 'readAloud.replacements';
  const documentPref = P + 'documentReplacements.user/' + S.fixture.key;
  const globals = JSON.parse(Services.prefs.getStringPref(globalPref, '[]'));
  const record = JSON.parse(Services.prefs.getStringPref(documentPref, '{"rows":[],"ts":0}'));
  const documents = Array.isArray(record.rows) ? record.rows : [];
  const globalText = globals.map(row => row.text);
  const documentText = documents.map(row => row.text);
  const expectedGlobal = ['İ', 'i\u0307', 'ς', 'Fig\\. '];
  const expectedDocument = ['İ', 'Σ'];
  const sameSet = (actual, expected) => actual.length === expected.length && expected.every(value => actual.includes(value));
  const baselinePulse = Number(S.baseline.prefs['documentReplacementsChanged'].value ?? 0);
  const pulse = Number(Services.prefs.getStringPref(P + 'documentReplacementsChanged', '0'));
  const result = {
    globalRows: globals.map(row => ({ text: row.text, mode: row.mode, matchCase: row.matchCase, readAs: row.readAs })),
    documentRows: documents.map(row => ({ text: row.text, mode: row.mode, matchCase: row.matchCase, readAs: row.readAs })),
    globalRowsPersisted: sameSet(globalText, expectedGlobal),
    documentRowsPersisted: sameSet(documentText, expectedDocument),
    regexTextEndsInSpace: globals.find(row => row.text === 'Fig\\. ')?.text.endsWith(' ') ?? false,
    regexReadAsEndsInSpace: globals.find(row => row.text === 'Fig\\. ')?.readAs.endsWith(' ') ?? false,
    documentChangePulseAdvanced: pulse > baselinePulse,
  };
  result.ok = result.globalRowsPersisted && result.documentRowsPersisted
    && result.regexTextEndsInSpace && result.regexReadAsEndsInSpace && result.documentChangePulseAdvanced;
  return JSON.stringify(result);
})()
