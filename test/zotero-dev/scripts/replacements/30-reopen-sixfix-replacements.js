// Reopen the saved document/global table for the #287 persistence and #288
// terminal-space editor checks.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.fixture || !S?.modal || S.modal.phase !== 'saved') throw new Error('saved Replacements dialog state is missing');
  S.modal.phase = 'inspect-reopened';
  const win = Zotero.getMainWindow();
  if (win.windowState === 2) win.restore();
  win.focus();
  const opened = JSON.parse(Zotero.ZoteroTTS.diagnostics.openReplacementsWindow(S.fixture.readerIndex));
  return JSON.stringify({ reopened: opened.opening === true, readerIndex: S.fixture.readerIndex });
})()
