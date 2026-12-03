// Restore the host only for reader page initialization and trusted input.
(async () => {
  const win = Zotero.getMainWindow();
  if (!win) throw new Error('Zotero host window is unavailable');
  const before = { state: win.windowState, selectedTab: win.Zotero_Tabs?.selectedID ?? null };
  if (win.windowState === win.STATE_MINIMIZED || win.windowState === 2) win.restore();
  await new Promise((resolve) => setTimeout(resolve, 500));
  win.focus();
  return JSON.stringify({ step: 'restore-window', before, afterState: win.windowState, focused: true });
})();
