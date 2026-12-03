// Issue #289: exercise focus preservation and Enter in the live Player, then
// favorite reorder in that same Player. The remaining-time values are
// controlled snapshots, as allowed by the case; provider and voice choices
// are restored before the disposable reader is closed.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const S = run?.state?.sixFix;
  if (!S?.baseline || !S?.fixture) throw new Error('six-fix baseline/fixture missing');
  const P = 'extensions.zotero.zotero-tts.';
  const d = Zotero.ZoteroTTS.diagnostics;
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const host = Zotero.getMainWindow();
  const readers = Zotero.Reader?._readers ?? [];
  const reader = readers.find(entry => entry.itemID === S.fixture.itemID);
  if (!reader?._internalReader?._readAloudManager || !reader._iframeWindow) throw new Error('live fixture reader is not ready');
  const readerIndex = readers.indexOf(reader);
  const manager = Components.utils.waiveXrays(reader._internalReader._readAloudManager);
  const hostDoc = Components.utils.waiveXrays(reader._iframeWindow.document);
  const playerState = async () => {
    const report = JSON.parse(await d.pluginPlayer());
    return report.readers?.[readerIndex]?.state ?? null;
  };
  const waitFor = async (predicate, ms = 7000) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (await predicate()) return true;
      await sleep(100);
    }
    return !!(await predicate());
  };
  const setOriginalPref = (key, saved) => {
    const name = P + key;
    if (!saved.userValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(name, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(name, saved.value);
  };
  const out = { ok: false, itemID: S.fixture.itemID, readerIndex, restored: {} };
  let childDoc = null;
  let childWin = null;
  let temporaryFavoritesOnly = false;
  let originalProvider = null;
  let originalVoice = null;
  let favoriteChanged = false;
  try {
    if (host.windowState === 2) host.restore();
    host.focus();
    host.Zotero_Tabs?.select?.(reader.tabID);
    if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('fixture volume is not muted');
    if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
        || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) throw new Error('paid voice tiers are enabled');
    const favoritesOnly = Services.prefs.getBoolPref(P + 'readAloud.favoritesOnly', false);
    if (favoritesOnly) {
      Services.prefs.setBoolPref(P + 'readAloud.favoritesOnly', false);
      temporaryFavoritesOnly = true;
    }
    const originalState = await playerState();
    if (!originalState) throw new Error('live Player snapshot is missing');
    originalProvider = originalState.provider;
    originalVoice = originalState.voice;
    out.original = { provider: originalProvider, voice: originalVoice, favorites: originalState.favorites ?? [] };
    out.providers = originalState.providers ?? [];

    const toggle = hostDoc.getElementById('ztts-player-toggle');
    if (!toggle) throw new Error('live Player toolbar button is missing');
    if (!JSON.parse(await d.pluginPlayer()).readers?.[readerIndex]?.open) toggle.click();
    const opened = await waitFor(async () => {
      try {
        const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.pluginPlayer());
        return !!report.readers?.[readerIndex]?.open && !!report.readers?.[readerIndex]?.ready;
      } catch { return false; }
    });
    if (!opened) throw new Error('live Player did not open within the poll ceiling');
    const frame = hostDoc.getElementById('ztts-player-frame');
    childWin = Components.utils.waiveXrays(frame.contentWindow);
    childDoc = childWin?.document ?? null;
    if (!childDoc?.querySelector('.player')) throw new Error('live Player document is inaccessible after its ready signal');
    if (!manager.paused && manager.active) reader._internalReader.toggleReadAloudPaused();
    await waitFor(() => !!manager.paused || !manager.active, 3000);
    out.managerBefore = { active: !!manager.active, paused: !!manager.paused, selectedTier: manager.selectedTier ?? null, selectedVoiceID: manager.selectedVoiceID ?? null };

    let state = await playerState();
    originalProvider = state.provider;
    originalVoice = state.voice;
    out.original = { provider: originalProvider, voice: originalVoice, favorites: state.favorites ?? [] };
    if (!state.providers || state.providers.length < 2) {
      out.providerCheck = { status: 'NOT TESTABLE', reason: 'fewer than two Provider options in the live Player' };
    } else {
      // Put the remaining-time row in place before opening the picker. Both
      // controlled snapshots keep it present, so the menu refresh must stay open.
      const beforeSnapshot = { ...state, remaining: [{ text: '5 min' }] };
      childWin.zttsUpdate(JSON.stringify(beforeSnapshot));
      childWin.zttsClosePopover?.();
      childDoc.querySelector('[data-pick="provider"]')?.click();
      const options = Array.from(childDoc.querySelectorAll('.popover .option'));
      const second = options[1] ?? null;
      if (!second) {
        out.providerCheck = { status: 'NOT TESTABLE', reason: 'second Provider option did not render' };
      } else {
        const secondValue = String(second.dataset.value ?? '');
        const secondLabel = String(second.textContent ?? '').trim();
        second.focus({ preventScroll: true });
        const focusedValueBefore = String(childDoc.activeElement?.dataset?.value ?? '');
        const refreshed = { ...state, remaining: [{ text: '4 min' }] };
        childWin.zttsUpdate(JSON.stringify(refreshed));
        const activeAfter = childDoc.activeElement;
        const focusPreserved = !!activeAfter?.isConnected
          && activeAfter.classList?.contains('option')
          && String(activeAfter.dataset?.value ?? '') === secondValue;
        const menuStayedOpen = !!childDoc.querySelector('.popover');
        const activeHost = Services.focus.activeWindow === host;
        out.providerCheck = {
          status: focusPreserved && menuStayedOpen ? 'PENDING_HOST' : 'FAIL',
          originalProvider,
          optionIndex: 1,
          optionValue: secondValue,
          optionLabel: secondLabel,
          focusedValueBefore,
          focusPreserved,
          menuStayedOpen,
          remainingBefore: beforeSnapshot.remaining[0].text,
          remainingAfter: refreshed.remaining[0].text,
          trustedKeydownConsumed: false,
          osWindowActive: activeHost,
        };
        if (!focusPreserved || !menuStayedOpen) {
          out.providerCheck.status = 'FAIL';
        } else if (secondValue === originalProvider) {
          out.providerCheck.status = 'NOT TESTABLE';
          out.providerCheck.reason = 'second Provider option is already selected';
        } else {
          const tip = Cc['@mozilla.org/text-input-processor;1'].createInstance(Ci.nsITextInputProcessor);
          tip.beginInputTransactionForTests(childWin);
          const keydownConsumed = tip.keydown(new childWin.KeyboardEvent('', { key: 'Enter', code: 'Enter', keyCode: 13 }));
          tip.keyup(new childWin.KeyboardEvent('', { key: 'Enter', code: 'Enter', keyCode: 13 }));
          out.providerCheck.trustedKeydownConsumed = keydownConsumed === 1;
          const deadline = Date.now() + 7000;
          let after = null;
          while (Date.now() < deadline) {
            after = await playerState();
            if (after?.provider === secondValue) break;
            await sleep(100);
          }
          out.providerCheck.hostProviderAfterEnter = after?.provider ?? null;
          out.providerCheck.providerDeliveredToHost = after?.provider === secondValue;
          out.providerCheck.chooseVoice = after?.chooseVoice ?? null;
          out.providerCheck.status = out.providerCheck.providerDeliveredToHost ? 'PASS'
            : !activeHost && keydownConsumed !== 1 ? 'NOT TESTABLE' : 'FAIL';
          if (out.providerCheck.status === 'NOT TESTABLE') {
            out.providerCheck.reason = 'the window was not OS-active and TIP did not deliver Enter';
          }
          state = after ?? state;
        }
      }
    }

    if (out.providerCheck?.status === 'NOT TESTABLE' && out.providerCheck.optionValue) {
      // The keyboard half needs an OS-active window. A regular click on the
      // same live Provider option sets up actual System voices for the
      // independent favorite-reorder check; it does not stand in for Enter.
      childWin.zttsClosePopover?.();
      childDoc.querySelector('[data-pick="provider"]')?.click();
      const option = Array.from(childDoc.querySelectorAll('.popover .option'))
        .find(button => String(button.dataset.value ?? '') === out.providerCheck.optionValue);
      option?.click();
      const deadline = Date.now() + 5000;
      let current = null;
      while (Date.now() < deadline) {
        current = await playerState();
        if (current?.provider === out.providerCheck.optionValue) break;
        await sleep(100);
      }
      out.providerCheck.controlledProviderSetup = current?.provider === out.providerCheck.optionValue;
      state = current ?? state;
    }

    if (out.providerCheck?.status === 'PASS' || out.providerCheck?.controlledProviderSetup === true) {
      // The chosen provider remains paused. Use a real voice catalog option
      // for the favorite action; no speech request is made by that command.
      state = await playerState();
      childDoc.querySelector('[data-pick="voice"]')?.click();
      const hearts = Array.from(childDoc.querySelectorAll('.popover .favorite-heart'));
      const target = hearts.find((heart, index) => index > 0 && !heart.classList.contains('favorite'))
        ?? hearts.find((heart, index) => index > 0 && heart.classList.contains('favorite'))
        ?? null;
      if (!target) {
        out.favoriteCheck = { status: 'NOT TESTABLE', voiceOptions: hearts.length, reason: 'no reorderable favorite button' };
      } else {
        const targetValue = String(target.dataset.value ?? '');
        const beforeIndex = hearts.indexOf(target);
        const wasFavorite = target.classList.contains('favorite');
        target.focus({ preventScroll: true });
        target.click();
        const deadline = Date.now() + 6000;
        let afterIndex = -1;
        let focusedFavorite = false;
        while (Date.now() < deadline) {
          const current = Array.from(childDoc.querySelectorAll('.popover .favorite-heart'));
          afterIndex = current.findIndex(heart => String(heart.dataset.value ?? '') === targetValue);
          const active = childDoc.activeElement;
          focusedFavorite = !!active?.isConnected && active.classList?.contains('favorite-heart')
            && String(active.dataset?.value ?? '') === targetValue;
          if (focusedFavorite && afterIndex >= 0) break;
          await sleep(100);
        }
        out.favoriteCheck = {
          status: focusedFavorite && afterIndex >= 0 && afterIndex !== beforeIndex ? 'PASS' : 'FAIL',
          voice: targetValue,
          beforeIndex,
          afterIndex,
          wasFavorite,
          focusedFavorite,
          voiceRows: hearts.length,
        };
        favoriteChanged = true;
      }
    }
  } catch (error) {
    out.scriptError = String(error?.message ?? error);
  } finally {
    // Restore the exact favorite pref now; the fixture reader is disposable
    // and final cleanup restores global voice memory/defaults after it closes.
    try {
      const saved = S.baseline.prefs['readAloud.favoriteVoices'];
      setOriginalPref('readAloud.favoriteVoices', saved);
      const now = Services.prefs.getStringPref(P + 'readAloud.favoriteVoices', '');
      out.restored.favoritesValue = now === saved.value;
      out.restored.favoritesUserValue = Services.prefs.prefHasUserValue(P + 'readAloud.favoriteVoices') === saved.userValue;
    } catch { out.restored.favoritesValue = false; }
    if (temporaryFavoritesOnly) {
      try { setOriginalPref('readAloud.favoritesOnly', S.baseline.prefs['readAloud.favoritesOnly']); } catch {}
    }
    out.restored.originalPlayerStateByDisposableFixture = true;
    out.restored.favoriteChangedDuringRun = favoriteChanged;
  }
  out.ok = out.providerCheck?.status === 'PASS'
    && out.favoriteCheck?.status === 'PASS'
    && out.restored.favoritesValue === true
    && out.restored.favoritesUserValue === true;
  return JSON.stringify(out);
})()
