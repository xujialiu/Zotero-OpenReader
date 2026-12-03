// Issue #288: run the saved trailing-space regex through the live diagnostic.
(async () => {
  const fixture = Zotero.ZoteroTTSRun?.state?.sixFix?.fixture;
  if (!fixture) throw new Error('six-fix Replacements fixture is missing');
  const input = 'Fig. 2 and Fig.3';
  const expected = 'Figure 2 and Fig.3';
  const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.replacementsPreview(input, fixture.readerIndex));
  const result = {
    input,
    speech: report.speech ?? null,
    expected,
    ms: report.ms ?? null,
    timedOut: report.timedOut ?? [],
  };
  result.ok = result.speech === expected && result.timedOut.length === 0;
  return JSON.stringify(result);
})()
