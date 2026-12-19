// Items 1 and 18. Leave the pane open for the switch combinations when
// requested. Inspect the modal in a separate step inside its event loop.
(async () => {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const host = Zotero.getMainWindow();
  if (host.windowState === 2) host.restore();
  Zotero.Utilities.Internal.openPreferences('zotero-tts@xujialiu.top');
  let win;
  for (let i = 0; i < 30; i++) {
    await sleep(250);
    win = Services.wm.getMostRecentWindow('zotero:pref');
    if (win?.Zotero_Preferences?.panes?.has('zotero-tts-pane')) break;
  }
  await win.Zotero_Preferences.navigateToPane('zotero-tts-pane');
  const doc = win.document;
  const find = selector => doc.querySelector(selector);
  const global = find('[data-l10n-id="ztts-global-replacements"]');
  const documentBox = find('[data-l10n-id="ztts-document-replacements"]');
  const edit = find('#ztts-replacements-open');
  const caption = find('[control="ztts-auto-scroll-mode"]');
  for (let i = 0; i < 40; i++) {
    await sleep(100);
    if (global?.label && documentBox?.label && win.getComputedStyle(caption).minHeight === '20px') break;
  }
  const center = el => {
    const rect = el.getBoundingClientRect();
    return rect.y + rect.height / 2;
  };
  const [first, second, third] = Array.from(doc.querySelectorAll('#ztts-auto-scroll-mode radio'), center);
  const out = {
    switches: [global, documentBox].map(el => ({ label: el.label, checked: el.checked,
      help: el.parentNode.querySelector('.ztts-help').getAttribute('help') })),
    consecutive: global.parentNode.nextElementSibling === documentBox.parentNode,
    edit: edit.label, besideGlobal: edit.parentNode === global.parentNode && !edit.disabled,
    captionDelta: center(caption) - first, pitch: [second - first, third - second],
    prefetchGap: find('#ztts-prefetch-requests').getBoundingClientRect().top
      - find('#ztts-prefetch-sentences').getBoundingClientRect().bottom,
  };
  if (Zotero.ZoteroTTSRun.params.openEditor) win.setTimeout(() => edit.doCommand(), 100);
  else win.close();
  return JSON.stringify(out);
})()
