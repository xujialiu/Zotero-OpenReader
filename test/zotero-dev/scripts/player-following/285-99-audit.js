(async () => {
  const run = Zotero.ZoteroTTSRun;
  const D = run.state.issue285Driver;
  const B = D.baseline;
  const out = { diskRestore: run.state.issue285Restore?.okOnDisk === true };
  const d = Zotero.ZoteroTTS.diagnostics;
  const memory = D.prefix + 'readAloud.memory';
  const layout = D.prefix + 'readAloud.playerLayout';
  const configs = { ...B.prefs, [layout]: B.playerLayoutBefore };
  const scrub = value => String(value)
    .replace(/https?:\/\/[^\s"]+/gi, '<url>')
    .replace(/((?:api[_-]?key|token|password|authorization)[\s:=]+)\S+/gi, '$1<redacted>');
  function classify(line) {
    const plugin = /\[zotero-tts\]|zotero-tts\.js/i.test(line);
    const dead = /(?:can't|cannot) access dead object/i.test(line);
    const startupNoise = /uncaught exception:\s*undefined/i.test(line);
    return { plugin, dead, startupNoise };
  }
  try {
    const startup = JSON.parse(d.startup());
    out.startup = { version: startup.version, ok: startup.steps.filter(step => step.ok).length,
      total: startup.steps.length, failed: startup.failed };
    const pos = JSON.parse(await d.position());
    const sync = JSON.parse(d.positionSync());
    const settings = JSON.parse(await d.settingsSync());
    const upload = JSON.parse(await d.settingsUpload());
    out.isolation = { folder: sync.folder, positions: sync.transport?.running, shared: sync.shared?.transport?.running,
      settings: settings.transport?.running, queued: pos.store?.queued, writing: pos.store?.writing,
      uploadPending: upload.autoUpload?.pending ?? false,
      nativeAutoSync: D.prefs.getBoolPref('extensions.zotero.sync.autoSync') };
    out.positions = { rows: pos.database?.rows, entries: sync.localEntries,
      tombstones: sync.tombstones, documents: sync.shared?.documents?.documents, shared: sync.shared?.documents?.items };

    // No reader or settings window should be around to learn a voice. Honor
    // the original user-value flags, with memory the final pref written.
    for (const [name, saved] of Object.entries(configs)) if (name !== memory) D.restore(name, saved);
    D.restore(memory, configs[memory]);
    await D.sleep(240);
    out.prefs = { restored: Object.entries(configs).filter(([name, value]) =>
      JSON.stringify(D.pref(name)) === JSON.stringify(value)).length,
      expected: Object.keys(configs).length, memoryAbsent: D.pref(memory).type === 0 && !D.pref(memory).user,
      layout: D.pref(layout), volume: D.pref(D.prefix + 'readAloud.volume') };
    const voiceBranch = D.prefs.getBranch(D.prefix + 'documentVoices.');
    out.documentVoicesExact = voiceBranch.getChildList('').length === Object.keys(B.documentVoices).length &&
      Object.entries(B.documentVoices).every(([key, value]) => voiceBranch.getStringPref(key, '') === value);
    out.items = run.params.keepItems.map(id => ({ id, present: !!Zotero.Items.get(id) }));
    out.instance = { pid: Services.appinfo.processID, profile: PathUtils.profileDir };
    out.host = { minimized: D.host.windowState === 2, selected: D.host.Zotero_Tabs.selectedID,
      readers: Array.from(Zotero.Reader._readers).map(reader => reader.itemID),
      settingsOpen: !!Services.wm.getMostRecentWindow('zotero:pref') };

    const errors = Array.from(Zotero.getErrors()).map(e => typeof e === 'string' ? e : JSON.stringify(e));
    const baselineCounts = new Map();
    for (const line of B.errors) baselineCounts.set(line, (baselineCounts.get(line) ?? 0) + 1);
    const added = errors.filter(line => {
      const n = baselineCounts.get(line) ?? 0;
      if (!n) return true;
      baselineCounts.set(line, n - 1);
      return false;
    });
    const debug = await Zotero.Debug.get();
    const debugLines = debug.split('\n').filter(line =>
      /\[zotero-tts\]|dead object|zotero-tts\.js/i.test(line) &&
      /error|exception|failed|cannot|can't|did not finish/i.test(line));
    out.errors = { baseline: B.errors.length, ring: errors.length, added: added.length,
      relevant: added.map(line => ({ ...classify(line), line: scrub(line) }))
        .filter(e => e.plugin || e.dead || e.startupNoise),
      debugRelevant: debugLines.map(scrub).slice(-20), debugRelevantCount: debugLines.length };
    out.ok = out.diskRestore && startup.steps.every(step => step.ok) && !startup.failed.length &&
      out.positions.rows === B.positionRows && out.positions.entries === B.positionSyncBefore.localEntries &&
      out.positions.tombstones === B.positionSyncBefore.tombstones && out.positions.documents === 0 && out.positions.shared === 0 &&
      out.prefs.restored === out.prefs.expected && out.documentVoicesExact && out.items.every(item => item.present) &&
      Object.values(out.isolation).every(value => value === false || value === 0) &&
      out.host.minimized && out.host.selected === B.windowBefore.selectedID && !out.host.readers.length && !out.host.settingsOpen;
  } catch (e) {
    out.error = scrub(e);
    out.ok = false;
  } finally {
    if (Zotero.Debug.storing !== B.debugWasStoring) Zotero.Debug.setStore(B.debugWasStoring);
    out.debugRestored = Zotero.Debug.storing === B.debugWasStoring;
  }
  return JSON.stringify(out);
})()
