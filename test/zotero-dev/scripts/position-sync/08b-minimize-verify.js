// Leave the host minimized between reader steps and confirm the platform state.
(async () => {
  const win = Zotero.getMainWindow();
  if (!win) throw new Error('Zotero host window is unavailable');
  const before = win.windowState;
  if (win.minimize) win.minimize(); else win.windowState = win.STATE_MINIMIZED;
  await new Promise((resolve) => setTimeout(resolve, 700));
  if (win.windowState !== 2 && win.STATE_MINIMIZED !== undefined) win.windowState = win.STATE_MINIMIZED;
  await new Promise((resolve) => setTimeout(resolve, 700));
  return JSON.stringify({ step: 'minimize-verify', before, state: win.windowState, minimized: win.windowState === 2 });
})();
