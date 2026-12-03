// Open the fixture's real document/global Replacements dialog and seed the
// modal action queue consumed by the synchronous helper below.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.fixture) throw new Error('Replacements fixture is missing');
  S.modal = {
    phase: 'open-add',
    cursor: 0,
    rows: [
      { scope: 'global', mode: 'exact', matchCase: false, text: 'İ', readAs: 'Global dotted capital I' },
      { scope: 'global', mode: 'exact', matchCase: false, text: 'i\u0307', readAs: 'Global small i with dot' },
      { scope: 'document', mode: 'exact', matchCase: false, text: 'İ', readAs: 'Document dotted capital I' },
      { scope: 'document', mode: 'exact', matchCase: false, text: 'Σ', readAs: 'Capital sigma' },
      { scope: 'document', mode: 'exact', matchCase: false, text: 'ς', readAs: 'Final sigma duplicate', duplicate: true },
      { scope: 'global', mode: 'exact', matchCase: false, text: 'ς', readAs: 'Global final sigma' },
      { scope: 'global', mode: 'regex', matchCase: false, text: 'Fig\\. ', readAs: 'Figure ' },
    ],
    results: [],
  };
  const host = Zotero.getMainWindow();
  if (host.windowState === 2) host.restore();
  host.focus();
  const opened = JSON.parse(Zotero.ZoteroTTS.diagnostics.openReplacementsWindow(S.fixture.readerIndex));
  return JSON.stringify({
    opened: opened.opening === true,
    readerIndex: S.fixture.readerIndex,
    plannedRows: S.modal.rows.length,
    windowState: host.windowState,
  });
})()
