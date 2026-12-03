// The favorite half of #289. It uses an actual listed System voice and the
// live Player page; only the provider/voice snapshot is a controlled draft.
(async () => {
  const S = Zotero.ZoteroTTSRun?.state?.sixFix;
  if (!S?.baseline || !S?.fixture) throw new Error('six-fix baseline/fixture missing');
  const P = 'extensions.zotero.zotero-tts.';
  const d = Zotero.ZoteroTTS.diagnostics;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const readers = Zotero.Reader?._readers ?? [];
  const reader = readers.find(entry => entry.itemID === S.fixture.itemID);
  if (!reader?._internalReader?._readAloudManager) throw new Error('fixture reader is not ready');
  const index = readers.indexOf(reader);
  const host = Zotero.getMainWindow();
  const hostDoc = Components.utils.waiveXrays(reader._iframeWindow.document);
  const frame = hostDoc.getElementById('ztts-player-frame');
  const childWin = frame?.contentWindow ? Components.utils.waiveXrays(frame.contentWindow) : null;
  const childDoc = childWin?.document ?? null;
  if (!childWin || !childDoc?.querySelector('.player')) throw new Error('live Player document is not ready');
  const playerState = async () => {
    const report = JSON.parse(await d.pluginPlayer());
    return report.readers?.[index]?.state ?? null;
  };
  const saved = S.baseline.prefs['readAloud.favoriteVoices'];
  const out = { ok: false, status: 'NOT TESTABLE', restored: {} };
  try {
    const state = await playerState();
    if (state?.provider !== 'system' || (state.voices?.length ?? 0) < 2) {
      out.reason = 'the live Player has no multi-voice System draft';
      return JSON.stringify(out);
    }
    out.providerDraft = state.provider;
    out.voiceRows = state.voices.length;
    childWin.zttsClosePopover?.();
    childDoc.querySelector('[data-pick="voice"]')?.click();
    let hearts = [];
    const openDeadline = Date.now() + 3000;
    while (Date.now() < openDeadline) {
      hearts = Array.from(childDoc.querySelectorAll('.popover .favorite-heart'));
      if (hearts.length >= 2) break;
      await sleep(50);
    }
    const target = hearts.find((heart, at) => at > 0 && !heart.classList.contains('favorite'))
      ?? hearts.find((heart, at) => at > 0 && heart.classList.contains('favorite'))
      ?? null;
    if (!target) {
      out.reason = 'no reorderable favorite button was rendered';
      return JSON.stringify(out);
    }
    const value = String(target.dataset.value ?? '');
    const beforeIndex = hearts.indexOf(target);
    const wasFavorite = target.classList.contains('favorite');
    const desiredFavorite = !wasFavorite;
    const originalFavoriteString = String(saved.value ?? '');
    target.focus({ preventScroll: true });
    target.click();
    const deadline = Date.now() + 6000;
    let afterIndex = -1;
    let focusedSameFavorite = false;
    let observedFavorite = wasFavorite;
    let preferenceChanged = false;
    while (Date.now() < deadline) {
      const current = Array.from(childDoc.querySelectorAll('.popover .favorite-heart'));
      const currentTarget = current.find(heart => String(heart.dataset.value ?? '') === value);
      afterIndex = current.findIndex(heart => String(heart.dataset.value ?? '') === value);
      observedFavorite = !!currentTarget?.classList.contains('favorite');
      preferenceChanged = Services.prefs.getStringPref(P + 'readAloud.favoriteVoices', '') !== originalFavoriteString;
      const active = childDoc.activeElement;
      focusedSameFavorite = !!active?.isConnected && active.classList?.contains('favorite-heart')
        && String(active.dataset?.value ?? '') === value;
      if (focusedSameFavorite && observedFavorite === desiredFavorite && preferenceChanged && afterIndex !== beforeIndex) break;
      await sleep(100);
    }
    out.favorite = { voice: value, wasFavorite, desiredFavorite, observedFavorite, beforeIndex, afterIndex,
      preferenceChanged, focusedSameFavorite, reorder: afterIndex !== beforeIndex };
    out.status = focusedSameFavorite && observedFavorite === desiredFavorite && preferenceChanged
      && afterIndex !== beforeIndex ? 'PASS' : 'FAIL';
  } catch (error) {
    out.status = 'NOT TESTABLE';
    out.reason = String(error?.message ?? error);
  } finally {
    try {
      const name = P + 'readAloud.favoriteVoices';
      if (!saved.userValue) {
        if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
      } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
      await sleep(350);
      const now = Services.prefs.getStringPref(name, '');
      out.restored.favoriteValue = now === saved.value;
      out.restored.favoriteUserValue = Services.prefs.prefHasUserValue(name) === saved.userValue;
    } catch { out.restored.favoriteValue = false; }
  }
  out.ok = out.status === 'PASS' && out.restored.favoriteValue === true && out.restored.favoriteUserValue === true;
  return JSON.stringify(out);
})()
