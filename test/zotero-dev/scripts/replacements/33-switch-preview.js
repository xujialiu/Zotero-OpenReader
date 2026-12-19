// Item 18. Use 00-baseline-six-fix, 01-preinstall-isolate, 02-configure-
// local-voice, 26-import-sixfix-fixture and 02-item1-settings-row first.
(async () => {
  const { state, params } = Zotero.ZoteroTTSRun;
  const fx = state.sixFix.fixture;
  const P = 'extensions.zotero.zotero-tts.';
  const diag = Zotero.ZoteroTTS.diagnostics;
  const win = Services.wm.getMostRecentWindow('zotero:pref');
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  if (!win || !fx || JSON.parse(await diag.positionSync()).folder) throw new Error('Missing isolated fixture or pane');
  const global = P + 'readAloud.replacements', documentList = P + 'documentReplacements.user/' + fx.key;
  if (!state.switchRows) {
    const row = (text, readAs) => ({ text, readAs, mode: 'exact', matchCase: true });
    state.switchRows = {
      global: JSON.stringify([row('Dr', 'Doctor'), row('St', 'Street')]),
      document: JSON.stringify({ rows: [row('Dr', 'Drive')], ts: Date.now() }),
    };
    Services.prefs.setStringPref(global, state.switchRows.global);
    Services.prefs.setStringPref(documentList, state.switchRows.document);
    Services.prefs.setStringPref(P + 'documentReplacementsChanged', '1');
  }
  for (const scope of ['global', 'document']) {
    const box = win.document.querySelector('[data-l10n-id="ztts-' + scope + '-replacements"]');
    if (box.checked !== params.enabled[scope]) box.click();
  }
  await sleep(180);
  const { enabled, readers } = JSON.parse(await diag.replacements());
  const { speech } = JSON.parse(await diag.replacementsPreview('Dr St', fx.readerIndex));
  const unchanged = Services.prefs.getStringPref(global) === state.switchRows.global
    && Services.prefs.getStringPref(documentList) === state.switchRows.document;
  const editAvailable = !win.document.getElementById('ztts-replacements-open').disabled;
  if (params.finish) {
    win.close();
    state.fixture = fx;
    Zotero.getMainWindow().focus();
  } else {
    diag.openReplacementsWindow(fx.readerIndex);
  }
  return JSON.stringify({ enabled, speech, unchanged, editAvailable, rows: readers[fx.readerIndex].rows });
})()
