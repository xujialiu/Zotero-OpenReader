(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const B = D.baseline;
  const out = {};
  const ids = run.params.keepItems;
  const attachments = [run.params.itemPDF, run.params.itemEPUB, run.params.itemSnapshot];
  const { host, prefs, prefix, parse, until, insist } = D;
  const memoryName = prefix + 'readAloud.memory';
  const voicesName = prefix + 'documentVoices.';
  const layoutName = prefix + 'readAloud.playerLayout';
  const settingsWasOpen = Services.wm.getMostRecentWindow('zotero:pref');
  const config = { ...B.prefs };
  if (B.playerLayoutBefore) config[layoutName] = B.playerLayoutBefore;
  const equal = (name, saved) => JSON.stringify(D.pref(name)) === JSON.stringify(saved);
  const fixtureItems = () => ids.map(id => ({ id, present: !!Zotero.Items.get(id) }));
  const start = run.runs[run.params.baselineRun]?.startedAt;
  const closeOnly = () => Array.from(Zotero.Reader._readers).filter(reader => attachments.includes(reader.itemID));
  const storeState = async () => {
    const position = await parse('position');
    const sync = await parse('positionSync');
    const settings = await parse('settingsSync');
    const upload = await parse('settingsUpload');
    return { position, sync, settings, upload };
  };
  const isolated = state => state.sync.folder === false && state.sync.transport?.running === false &&
    state.sync.shared?.transport?.running === false && state.settings.transport?.running === false &&
    !state.upload.autoUpload?.pending && state.position.store?.queued === 0 &&
    state.position.store?.writing === false;

  try {
    insist(B.readers.length === 0 && B.positionRows === 0 && Array.isArray(ids) &&
      fixtureItems().every(item => item.present) && Number.isFinite(Date.parse(start)), 'original isolated fixture baseline could not be established');
    insist(!settingsWasOpen, 'unexpected preferences window during a reader-only pass');
    for (const reader of closeOnly()) {
      if (reader._internalReader?._readAloudManager?.active) reader._internalReader.toggleReadAloudPopup(false);
      const flushed = reader._flushState?.();
      if (flushed) await flushed;
      await D.close(reader.itemID);
    }
    out.readers = Array.from(Zotero.Reader._readers).map(reader => reader.itemID);
    insist(out.readers.length === B.readers.length, 'fixture readers still open');
    const state = await until(storeState, isolated, 12000, 240);
    insist(isolated(state), 'position store and WebDAV did not quiet down');
    out.before = { rows: state.position.database.rows, entries: state.sync.localEntries,
      tombstones: state.sync.tombstones, documents: state.sync.shared.documents,
      original: { rows: B.positionRows, entries: B.positionSyncBefore.localEntries,
        tombstones: B.positionSyncBefore.tombstones, documents: B.positionSyncBefore.shared.documents } };

    out.native = [];
    const fixtures = attachments.map(id => Zotero.Items.get(id));
    for (const item of fixtures) {
      const info = { id: item.id };
      const path = PathUtils.join(Zotero.Attachments.getStorageDirectory(item).path, '.zotero-reader-state');
      if (await IOUtils.exists(path)) {
        const stat = await IOUtils.stat(path);
        info.createdAfterBaseline = typeof stat.creationTime === 'number' && stat.creationTime >= Date.parse(start);
        info.createdAt = stat.creationTime ?? null;
        if (info.createdAfterBaseline) {
          await IOUtils.remove(path);
          info.fileRemoved = !(await IOUtils.exists(path));
        }
      }
      // The exact fixture state file proves this was the first local reader use
      // since the pre-imported test attachments were prepared.
      if (info.createdAfterBaseline) {
        await Zotero.SyncedSettings.clear(Zotero.Libraries.userLibraryID, item._getLastPageIndexSettingKey());
        await item.setAttachmentLastReadAloudPosition(null);
      }
      info.nativePageUnset = item.getAttachmentLastPageIndex() === null;
      info.nativeReadAloudUnset = item.getAttachmentLastReadAloudPosition() === null;
      info.localReaderStateAbsent = !(await IOUtils.exists(path));
      out.native.push(info);
    }

    const db = new Zotero.DBConnection(state.position.database.path);
    try {
      const fixtureKeys = fixtures.map(item => [item.libraryID, item.key]);
      const attachmentFor = row => fixtures.find(item => item.libraryID === Number(row.libraryID) && item.key === String(row.key));
      const rows = await db.queryAsync('SELECT libraryID, key FROM positions');
      const docs = await db.queryAsync('SELECT libraryID, key, documentId FROM documents');
      const shared = await db.queryAsync('SELECT documentId, format FROM document_positions');
      const tombstones = Number(await db.valueQueryAsync('SELECT COUNT(*) FROM deletions'));
      const documentBaseline = B.positionSyncBefore.shared.documents;
      const documentFor = row => docs.find(doc => String(doc.documentId) === String(row.documentId));
      insist(rows.every(attachmentFor) && docs.every(attachmentFor) && shared.every(documentFor) &&
        tombstones === B.positionSyncBefore.tombstones && documentBaseline?.documents === 0 &&
        documentBaseline?.items === 0, 'position tables include rows outside the isolated fixture baseline');
      out.fixtureSharedPositions = shared.map(row => ({
        fixtureId: attachmentFor(documentFor(row)).id, format: String(row.format),
      }));
      await db.executeTransaction(async () => {
        for (const row of shared) {
          await db.queryAsync('DELETE FROM document_positions WHERE documentId = ?', [String(row.documentId)]);
        }
        for (const key of fixtureKeys) {
          await db.queryAsync('DELETE FROM positions WHERE libraryID = ? AND key = ?', key);
          await db.queryAsync('DELETE FROM documents WHERE libraryID = ? AND key = ?', key);
        }
      });
      out.disk = {
        positions: Number(await db.valueQueryAsync('SELECT COUNT(*) FROM positions')),
        documents: Number(await db.valueQueryAsync('SELECT COUNT(*) FROM documents')),
        tombstones: Number(await db.valueQueryAsync('SELECT COUNT(*) FROM deletions')),
        shared: Number(await db.valueQueryAsync('SELECT COUNT(*) FROM document_positions')),
      };
    } finally {
      await db.closeDatabase();
    }
  } catch (e) {
    out.error = String(e);
    out.stack = e.stack;
  } finally {
    const savedDocumentVoices = B.documentVoices;
    const branch = prefs.getBranch(voicesName);
    for (const k of branch.getChildList('')) if (!(k in savedDocumentVoices)) prefs.clearUserPref(voicesName + k);
    for (const [k, v] of Object.entries(savedDocumentVoices)) {
      if (branch.getStringPref(k, '') !== v) branch.setStringPref(k, v);
    }
    for (const [name, saved] of Object.entries(config)) if (name !== memoryName) D.restore(name, saved);
    host.Zotero_Tabs.select(B.windowBefore.selectedID);
    const bounds = () => ({ x: host.screenX, y: host.screenY, width: host.outerWidth, height: host.outerHeight });
    const initialWindow = B.windowBefore;
    const original = initialWindow.state === 2 && B.geometryState !== undefined
      ? { ...initialWindow, state: B.geometryState }
      : initialWindow;
    if (host.windowState === 2 && original.state !== 2) host.restore();
    if (original.state !== 2) await until(() => host.windowState, state => state !== 2, 3500);
    if (original.state === 1 && host.windowState !== 1) host.maximize();
    if (original.state === 3 && host.windowState === 1) host.restore();
    const current = bounds();
    if (original.state === 3) {
      const expected = original.bounds;
      if (current.x !== expected.x || current.y !== expected.y) host.moveTo(expected.x, expected.y);
      if (current.width !== expected.width || current.height !== expected.height) host.resizeTo(expected.width, expected.height);
    }
    await D.sleep(550);
    out.window = { beforeMinimize: { state: host.windowState, bounds: bounds() }, original, initiallyMinimized: initialWindow.state === 2,
      selected: host.Zotero_Tabs.selectedID };
    host.minimize();
    await until(() => host.windowState, state => state === 2, 3500);
    out.window.minimized = host.windowState === 2;
    // Voice observers must have settled before the original absent memory
    // is cleared. This is the final preference write.
    D.restore(memoryName, config[memoryName]);
    await D.sleep(450);
    out.prefs = Object.fromEntries(Object.entries(config).map(([name, saved]) => [name, equal(name, saved)]));
    out.documentVoicesExact = branch.getChildList('').length === Object.keys(savedDocumentVoices).length &&
      Object.entries(savedDocumentVoices).every(([k, v]) => branch.getStringPref(k, '') === v);
    out.fixtureItems = fixtureItems();
    out.settingsWindowOpen = !!Services.wm.getMostRecentWindow('zotero:pref');
    const live = await storeState();
    out.quiet = isolated(live);
    out.inMemory = { entries: live.sync.localEntries, tombstones: live.sync.tombstones,
      documents: live.sync.shared.documents, rows: live.position.database.rows };
    out.okOnDisk = !out.error && out.quiet && out.native.every(item => item.nativePageUnset &&
      item.nativeReadAloudUnset && item.localReaderStateAbsent) && out.disk.positions === B.positionRows &&
      out.disk.tombstones === B.positionSyncBefore.tombstones && out.disk.documents === B.positionSyncBefore.shared.documents.documents &&
      out.disk.shared === B.positionSyncBefore.shared.documents.items &&
      Object.values(out.prefs).every(Boolean) && out.documentVoicesExact &&
      out.fixtureItems.every(item => item.present) && out.window.minimized &&
      out.window.selected === original.selectedID && JSON.stringify(out.window.beforeMinimize.bounds) === JSON.stringify(original.bounds) &&
      out.window.beforeMinimize.state === original.state && !out.settingsWindowOpen;
  }
  run.state.issue285Restore = out;
  return JSON.stringify(out);
})()
