(async () => {
  const out = { steps: [] };
  const step = async (name, fn) => {
    try { out[name] = await fn(); } catch (e) { out.steps.push(name + ': ' + String(e)); }
  };
  const openPane = async () => {
    const win = Services.wm.getMostRecentWindow('zotero:pref');
    if (win) { win.close(); while (Services.wm.getMostRecentWindow('zotero:pref')) await new Promise((r) => setTimeout(r, 100)); }
    await Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
    let prefWin = null;
    const deadline = Date.now() + 10000;
    while (!prefWin && Date.now() < deadline) {
      prefWin = Services.wm.getMostRecentWindow('zotero:pref');
      if (!prefWin) await new Promise((r) => setTimeout(r, 100));
    }
    await prefWin.Zotero_Preferences.navigateToPane('zotero-tts-pane');
    const deadline2 = Date.now() + 10000;
    while (Date.now() < deadline2) {
      if (prefWin.document.getElementById('ztts-provider-openai-official')) break;
      await new Promise((r) => setTimeout(r, 100));
    }
    return prefWin;
  };
  let win = null;
  await step('open', async () => { win = await openPane(); return { open: !!win, pane: !!win?.document?.querySelector('.ztts-pane') }; });
  await step('read', async () => {
    const ids = ['ztts-skip-epub-footnote-markers', 'ztts-skip-epub-footnotes', 'ztts-favorites-only'];
    const boxes = {};
    for (const id of ids) {
      const box = win.document.getElementById(id);
      boxes[id] = {
        found: !!box,
        checked: box ? !!box.checked : null,
        label: box?.getAttribute('label') ?? null,
        dataL10nId: box?.getAttribute('data-l10n-id') ?? null,
        preference: box?.getAttribute('preference') ?? null,
        labelEl: box ? (box.querySelector('.checkbox-label')?.textContent ?? null) : null,
      };
    }
    const l10n = {};
    for (const id of ['ztts-skip-epub-footnote-markers', 'ztts-skip-epub-footnotes']) {
      const help = win.document.querySelector(`[data-l10n-id="ztts-help-${id}"]`);
      l10n[id] = { helpText: help?.getAttribute('help') ?? null };
    }
    return { boxes, l10n, language: Zotero.locale, debugStore: !!Zotero.Debug.storing };
  });
  await step('debugOn', async () => { Zotero.Debug.setStore(true); return { storing: !!Zotero.Debug.storing }; });
  await step('close', async () => {
    win?.close();
    let open = !!Services.wm.getMostRecentWindow('zotero:pref');
    const deadline = Date.now() + 5000;
    while (open && Date.now() < deadline) { await new Promise((r) => setTimeout(r, 100)); open = !!Services.wm.getMostRecentWindow('zotero:pref'); }
    Zotero.ZoteroTTSRun.state.settingsClosed = !open;
    return { closed: !open };
  });
  return JSON.stringify(out, null, 1);
})()
