(async () => {
  const { fixturesDir } = Zotero.ZoteroTTSRun.params;
  const d = Zotero.ZoteroTTS.diagnostics;
  const win = Zotero.getMainWindow();
  const tabs = win.Zotero_Tabs;
  const tab = tabs.selectedID;
  const bounds = () => [win.screenX, win.screenY, win.outerWidth, win.outerHeight].join();
  const geometry = bounds();
  const storing = Zotero.Debug.storing;
  const premium = 'reader.readAloud.switchedFromPremium';
  const names = [premium, 'reader.readAloudVoices', 'zotero-tts.readAloud.volume',
    'zotero-tts.webdav.enabled', 'zotero-tts.readAloud.memory'];
  const read = name => [Zotero.Prefs.get(name), Services.prefs.prefHasUserValue('extensions.zotero.' + name)];
  const saved = names.map(read);
  const same = i => JSON.stringify(saved[i]) === JSON.stringify(read(names[i]));
  const audit = async () => ({
    readers: Zotero.Reader._readers.length,
    settings: !!Services.wm.getMostRecentWindow('zotero:preferences'),
    rows: JSON.parse(await d.position()).database.rows,
    folder: JSON.parse(await d.positionSync()).folder,
    volume: read(names[2])[0], tab: tabs.selectedID, window: win.windowState,
  });
  const wait = async test => {
    for (let i = 0; i < 60; i++) {
      if (await test()) return;
      await Zotero.Promise.delay(100);
    }
    throw Error('Timeout ' + test);
  };
  const { AddonManager } = ChromeUtils.importESModule('resource://gre/modules/AddonManager.sys.mjs');
  const addon = await AddonManager.getAddonByID('zotero-tts@xujialiu.top');
  const before = await audit();
  const out = { before, compatible: addon.isCompatible, active: addon.isActive };
  if (!out.compatible || !out.active || before.readers || before.settings ||
      before.folder !== false || before.volume !== 0 || before.window !== 2) throw Error(JSON.stringify(out));

  let item, reader;
  Zotero.Debug.setStore(true);
  const offset = (await Zotero.Debug.get()).length;
  try {
    item = await Zotero.Attachments.importFromFile({
      file: PathUtils.join(fixturesDir, 'fixture-a.pdf'),
      libraryID: Zotero.Libraries.userLibraryID, title: 'OpenReader #534',
    });
    win.restore();
    reader = await Zotero.Reader.open(item.id);
    await wait(() => reader._internalReader?._readAloudManager);
    const r = reader._internalReader;
    await wait(() => r._primaryView?._pages?.length && tabs.selectedID === reader.tabID);
    const view = r._primaryView;
    const viewer = view._iframeWindow.PDFViewerApplication.pdfViewer;
    const follow = async () => JSON.parse(await d.sentenceInView())[0];
    out.interfaces = JSON.parse(await d.patches()).interfaces;
    const api = r._readAloudRemoteInterface;
    out.sync = api.setSwitchedFromPremium(true) === undefined;
    out.getter = api.getSwitchedFromPremium();
    out.native = [saved[0], read(premium)];
    out.session = !!r._sdtDocumentSession;
    const doc = await r._loadSDT();
    out.blocks = doc.structure.content.length;
    out.mapper = !!doc.mapper;
    // An idle tab can acquire Follow ownership on its first native navigation.
    const clone = value => Components.utils.cloneInto(value, reader._iframeWindow);
    if (!(await follow()).owned) {
      view.navigateToPosition(clone({ pageIndex: 0, rects: [[72, 700, 160, 720]] }),
        clone({ ifNeeded: true }));
    }
    out.initial = await follow();
    if (!out.initial.following) throw Error('Automatic Follow unavailable');
    out.from = viewer.currentPageNumber;
    const target = { pageIndex: 1, rects: [[72, 300, 160, 320]] };
    view._searchController._onNavigate(clone(target));
    await wait(() => viewer.currentPageNumber === 2);
    out.to = viewer.currentPageNumber;
    out.final = await follow();
    out.playback = r._readAloudManager.active;
  } catch (e) {
    out.error = String(e);
  } finally {
    win.minimize();
    try {
      if (reader) tabs.close(reader.tabID);
      if (item) {
        await wait(() => !Zotero.Reader._readers.length);
        await item.eraseTx();
        out.erased = !(await Zotero.Items.getAsync(item.id));
      }
      tabs.select(tab);
      await Zotero.Promise.delay(500);
    } finally {
      names.forEach((name, i) => {
        if (!same(i)) saved[i][1] ? Zotero.Prefs.set(name, saved[i][0]) : Zotero.Prefs.clear(name);
      });
      out.restored = names.map((_, i) => same(i));
      out.after = await audit();
      out.bounds = bounds() === geometry;
      const lines = (await Zotero.Debug.get()).slice(offset).split('\n')
        .filter(line => /\[zotero-tts\]|zotero-tts\.js|dead object/i.test(line));
      out.log = lines.length;
      out.suspect = lines.filter(line => /error|fail|dead object|zotero-tts\.js/i.test(line)).length;
      Zotero.Debug.setStore(storing);
      out.debugRestored = Zotero.Debug.storing === storing;
    }
  }
  return JSON.stringify(out);
})()
