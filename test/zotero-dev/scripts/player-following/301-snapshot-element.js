// Issue #301: follow timed words inside the snapshot's scrollable article,
// then confirm manual follow keeps that article still.
(async () => {
  const run = Zotero.ZoteroTTSRun;
  const S = run?.state?.sixFix;
  const params = run?.params ?? {};
  if (!S?.baseline) throw new Error('six-fix baseline is missing');
  const P = 'extensions.zotero.zotero-tts.';
  const snapshotPath = params.snapshotPath;
  const voiceID = 'local::af_bella';
  const host = Zotero.getMainWindow();
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const waive = value => value && (typeof value === 'object' || typeof value === 'function') ? Components.utils.waiveXrays(value) : value;
  const out = { status: 'NOT TESTABLE', fixture: 'snapshot-internal-scroller.html' };
  let parent = null, snapshot = null, reader = null, manager = null, childDoc = null;
  const itemIDs = [];
  const restorePref = (key, saved) => {
    const name = P + key;
    if (!saved.userValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(name, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(name, saved.value);
  };
  const pluginState = async (index) => {
    const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.pluginPlayer());
    return report.readers?.[index]?.state ?? null;
  };
  const engineEntry = async (itemID) => {
    const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
    return (report.readers ?? []).find(entry => entry.itemID === itemID) ?? null;
  };
  const autoRow = async index => {
    const rows = JSON.parse(await Zotero.ZoteroTTS.diagnostics.autoScroll());
    return rows[index] ?? null;
  };
  const waitFor = async (predicate, timeout = 7000, interval = 50) => {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      if (await predicate()) return true;
      await sleep(interval);
    }
    return !!(await predicate());
  };

  try {
    if (!String(snapshotPath).endsWith('/fixtures/snapshot-internal-scroller.html')) throw new Error('assigned internal-scroller fixture path missing');
    if (Services.prefs.getIntPref(P + 'readAloud.volume', -1) !== 0) throw new Error('plugin volume is not muted');
    if (Services.prefs.getBoolPref(P + 'zotero-standard.enabled', true)
        || Services.prefs.getBoolPref(P + 'zotero-premium.enabled', true)) throw new Error('paid voice tiers are enabled');
    Services.prefs.setStringPref(P + 'readAloud.autoScrollMode', 'line');
    Services.prefs.setBoolPref(P + 'readAloud.defaultAutoScroll', true);
    Services.prefs.setBoolPref(P + 'highlight.word', true);

    parent = new Zotero.Item('document');
    parent.setField('title', 'Six-fix #301 snapshot parent');
    await parent.saveTx();
    itemIDs.push(parent.id); S.items.push(parent.id);
    snapshot = await Zotero.Attachments.importSnapshotFromFile({
      file: snapshotPath,
      url: 'file://' + snapshotPath,
      title: 'Six-fix #301 internal scroller snapshot',
      contentType: 'text/html',
      charset: 'utf-8',
      parentItemID: parent.id,
    });
    itemIDs.push(snapshot.id); S.items.push(snapshot.id);
    const ensured = await Zotero.SDT.ensure(snapshot.id, { isPriority: true });
    out.sdtEnsured = ensured === true;
    if (!out.sdtEnsured) throw new Error('Zotero.SDT.ensure did not prepare the real snapshot');

    if (host.windowState === 2) host.restore();
    host.focus();
    await Zotero.Reader.open(snapshot.id);
    const readerDeadline = Date.now() + 24000;
    while (Date.now() < readerDeadline) {
      reader = (Zotero.Reader?._readers ?? []).find(entry => entry.itemID === snapshot.id) ?? null;
      if (reader?._internalReader?._readAloudManager && reader?._iframeWindow) break;
      await sleep(200);
    }
    if (!reader?._internalReader?._readAloudManager) throw new Error('snapshot reader did not become ready');
    if (reader.tabID) host.Zotero_Tabs?.select?.(reader.tabID);
    const readerIndex = (Zotero.Reader._readers ?? []).indexOf(reader);
    const ir = reader._internalReader;
    manager = waive(ir._readAloudManager);
    const view = waive(ir._primaryView);
    const viewWin = waive(view?._iframeWindow);
    const doc = waive(view?._iframeDocument);
    const article = doc?.getElementById('article') ?? null;
    if (!viewWin || !article) throw new Error('internal scroller element was not found in the real snapshot');
    const root = doc.documentElement;
    out.layout = {
      rootScrollHeight: root.scrollHeight,
      rootClientHeight: root.clientHeight,
      rootScrollWidth: root.scrollWidth,
      rootClientWidth: root.clientWidth,
      rootScrollY: viewWin.scrollY,
      articleClientHeight: article.clientHeight,
      articleScrollHeight: article.scrollHeight,
      articleScrollTopBefore: article.scrollTop,
      articleOverflowY: viewWin.getComputedStyle(article).overflowY,
    };
    if (article.scrollHeight <= article.clientHeight * 2 || root.scrollHeight > root.clientHeight + 1 || viewWin.scrollY !== 0) {
      throw new Error('snapshot did not have a viewport-sized root and a tall internal scroller');
    }

    const toggle = Components.utils.waiveXrays(reader._iframeWindow.document).getElementById('ztts-player-toggle');
    if (!toggle) throw new Error('live Player toolbar button is missing');
    toggle.click();
    const opened = await waitFor(async () => {
      const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.pluginPlayer());
      const row = report.readers?.[readerIndex];
      return !!row?.open && !!row?.ready;
    }, 8000, 100);
    if (!opened) throw new Error('live Player did not open for the snapshot');
    const hostDoc = Components.utils.waiveXrays(reader._iframeWindow.document);
    const frame = hostDoc.getElementById('ztts-player-frame');
    const childWin = frame?.contentWindow ? waive(frame.contentWindow) : null;
    childDoc = childWin?.document ?? null;
    if (!childDoc?.querySelector('.player')) throw new Error('live Player frame did not expose its document');
    const active = await waitFor(() => !!manager.active, 8000, 100);
    if (!active) throw new Error('local fixture reading did not start');
    out.voice = manager.selectedVoiceID ?? null;
    if (out.voice !== voiceID) throw new Error('snapshot reading did not use the listed free Kokoro voice');
    if (!manager.paused) ir.toggleReadAloudPaused();
    await waitFor(() => !!manager.paused, 3000, 50);

    const markerInfo = [];
    const locateMarker = marker => {
      const walker = doc.createTreeWalker(article, viewWin.NodeFilter.SHOW_TEXT);
      let node;
      while ((node = walker.nextNode())) {
        const text = String(node.nodeValue ?? '');
        const at = text.indexOf(marker);
        if (at < 0) continue;
        const range = doc.createRange();
        range.setStart(node, at); range.setEnd(node, at + marker.length);
        const rect = range.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
      }
      return null;
    };
    for (let n = 0; n < 180; n++) {
      const word = 'marker' + String(n).padStart(3, '0');
      const rect = locateMarker(word);
      if (rect) markerInfo.push({ number: n, word, rect });
    }
    out.markersFound = markerInfo.length;

    const source = waive(ir._readAloudSegments?.segments ?? []);
    const segmentSummaries = [];
    let candidate = null;
    for (let i = 0; i < (source?.length ?? 0); i++) {
      const segment = waive(source[i]);
      const text = String(segment?.text ?? '');
      const segmentMarkers = markerInfo.filter(info => text.includes(info.word)).map(info => ({ ...info, charStart: text.indexOf(info.word) }));
      segmentSummaries.push({ index: i, textLength: text.length, markers: segmentMarkers.length,
        firstMarker: segmentMarkers[0]?.number ?? null, lastMarker: segmentMarkers.at(-1)?.number ?? null });
      let pair = null;
      for (let a = 0; a < segmentMarkers.length - 1; a++) {
        if (segmentMarkers[a].rect.top > article.clientHeight - 25) continue;
        for (let b = a + 1; b < Math.min(segmentMarkers.length, a + 5); b++) {
          if (Math.abs(segmentMarkers[a].rect.top - segmentMarkers[b].rect.top) <= 1) { pair = [segmentMarkers[a], segmentMarkers[b]]; break; }
          if (segmentMarkers[b].rect.top > segmentMarkers[a].rect.top + 2) break;
        }
        if (pair) break;
      }
      const later = pair ? segmentMarkers.find(info => info.number > pair[1].number && info.rect.top >= article.clientHeight - 1)
        ?? segmentMarkers.find(info => info.number > pair[1].number && info.rect.top > pair[0].rect.top + 1) : null;
      if (!candidate && pair && later) candidate = { segment, index: i, text, markers: segmentMarkers, pair, later };
    }
    out.segmentSummaries = segmentSummaries;
    if (!candidate) {
      out.status = 'NOT TESTABLE';
      out.reason = 'no individual reader Segment contained a same-line pair and a later-line marker';
    } else {
      const { segment, index: segmentIndex, text: segmentText, markers, pair: linePair, later } = candidate;
      const markerAtStart = new Map(markers.map(info => [info.charStart, info]));
      const controller = waive(manager._controller);
      const timestamps = waive(controller?.getTimestampsForSegment?.(segment) ?? []);
      out.segment = { index: segmentIndex, textLength: segmentText.length, markerCount: markers.length, timestampCount: timestamps?.length ?? 0,
        firstTimestamp: timestamps?.[0] ? { start: timestamps[0].start, end: timestamps[0].end, charStart: timestamps[0].charStart, charEnd: timestamps[0].charEnd } : null,
        lastTimestamp: timestamps?.length ? { start: timestamps[timestamps.length - 1].start, end: timestamps[timestamps.length - 1].end, charStart: timestamps[timestamps.length - 1].charStart, charEnd: timestamps[timestamps.length - 1].charEnd } : null };
      out.sameLinePair = linePair.map(info => ({ word: info.word, charStart: info.charStart, initialRectTop: info.rect.top }));
      out.laterLineTarget = { word: later.word, charStart: later.charStart, initialRectTop: later.rect.top };

      const stateBeforePlay = await pluginState(readerIndex);
      if (stateBeforePlay?.followMode !== 'A') {
        childDoc.querySelector('.mode')?.click();
        await waitFor(async () => (await pluginState(readerIndex))?.followMode === 'A', 3000, 100);
      }
      out.followBefore = await autoRow(readerIndex);
      if (manager.paused) childDoc.querySelector('.play')?.click();
      const engineSnapshot = async () => {
        const engine = JSON.parse(await Zotero.ZoteroTTS.diagnostics.engine());
        return (engine.readers ?? []).find(entry => entry.itemID === snapshot.id) ?? null;
      };
      const e1 = await engineSnapshot();
      await sleep(600);
      const e2 = await engineSnapshot();
      out.audioProbe = {
        state: e2?.audio?.state ?? null,
        playbackTime: [e1?.session?.playbackTime ?? null, e2?.session?.playbackTime ?? null],
        advancing: typeof e1?.session?.playbackTime === 'number' && typeof e2?.session?.playbackTime === 'number'
          && e2.session.playbackTime > e1.session.playbackTime,
      };
      if (!out.audioProbe.advancing) {
        out.status = 'NOT TESTABLE';
        out.reason = 'the fixture audio clock did not advance; live word-follow movement cannot be judged';
      } else if ((out.followBefore?.kind !== 'snapshot') || out.followBefore?.patched !== true || out.followBefore?.following !== true) {
        out.status = 'FAIL';
        out.reason = 'snapshot follower was not attached in A before word movement';
      } else {
        const targets = new Set([linePair[0].number, linePair[1].number, later.number]);
        const activeEvents = new Map();
        const mEvents = [];
        const mSeenMarkers = new Set();
        let switchedM = false;
        let mScrollStart = null;
        let mFollowRow = null;
        const markerDeadline = Date.now() + 11500;
        while (Date.now() < markerDeadline) {
          const timestamp = waive(manager.activeTimestamp);
          const start = Number(timestamp?.charStart);
          const info = markerAtStart.get(start);
          if (info && targets.has(info.number) && !activeEvents.has(info.number)) {
            const rect = locateMarker(info.word);
            const event = { word: info.word, charStart: start, articleScrollTop: article.scrollTop,
              rootScrollY: viewWin.scrollY, rect };
            activeEvents.set(info.number, event);
            if (info.number === later.number && !switchedM) {
              await sleep(150);
              const afterA = locateMarker(info.word);
              event.afterScroll = article.scrollTop;
              event.afterRect = afterA;
              childDoc.querySelector('.mode')?.click();
              switchedM = await waitFor(async () => (await pluginState(readerIndex))?.followMode === 'M', 3000, 50);
              mScrollStart = article.scrollTop;
              mFollowRow = await autoRow(readerIndex);
            }
          }
          if (switchedM && info && info.number > later.number && !mSeenMarkers.has(info.number)) {
            mSeenMarkers.add(info.number);
            mEvents.push({ word: info.word, articleScrollTop: article.scrollTop, rootScrollY: viewWin.scrollY });
          }
          if (switchedM && mEvents.length >= 3) break;
          await sleep(20);
        }
        out.lineEvents = [...activeEvents.values()];
        out.manualFollow = { switched: switchedM, row: mFollowRow, scrollTopAtEntry: mScrollStart,
          laterWords: mEvents, scrollStayed: mEvents.length >= 2 && mEvents.every(event => Math.abs(event.articleScrollTop - mScrollStart) <= 1)
            && mEvents.every(event => Math.abs(event.rootScrollY) <= 1) };
        const samePairEvents = linePair.map(info => activeEvents.get(info.number) ?? null);
        out.sameLineStable = samePairEvents.every(Boolean)
          && Math.abs(samePairEvents[0].articleScrollTop - samePairEvents[1].articleScrollTop) <= 1;
        const laterEvent = activeEvents.get(later.number) ?? null;
        const laterRect = laterEvent?.afterRect ?? laterEvent?.rect ?? null;
        const articleBox = article.getBoundingClientRect();
        const laterWordInView = !!laterRect && laterRect.top >= articleBox.top - 1 && laterRect.bottom <= articleBox.bottom + 1;
        const internalMoved = !!laterEvent && (laterEvent.afterScroll ?? laterEvent.articleScrollTop) > out.layout.articleScrollTopBefore + 1;
        const rootStill = Math.abs(viewWin.scrollY) <= 1;
        out.automaticFollow = { internalMoved, laterWordInView, rootScrollY: viewWin.scrollY, rootStill,
          laterWord: later.word, scrollTopBefore: out.layout.articleScrollTopBefore,
          scrollTopAtWord: laterEvent?.articleScrollTop ?? null, scrollTopAfter: laterEvent?.afterScroll ?? null,
          last: (await autoRow(readerIndex))?.last ?? null };
        out.automaticFollow.elementReason = out.automaticFollow.last?.reason === 'element';
        const mPass = out.manualFollow.switched && out.manualFollow.row?.following === false && out.manualFollow.scrollStayed;
        const observedTargets = samePairEvents.every(Boolean) && !!laterEvent && mEvents.length >= 2;
        if (!observedTargets) {
          out.status = 'NOT TESTABLE';
          out.reason = 'timed-word sampling did not capture the same-line pair, later line, and manual-follow updates';
        } else {
          out.status = internalMoved && laterWordInView && rootStill && out.sameLineStable
            && out.automaticFollow.elementReason && mPass ? 'PASS' : 'FAIL';
        }
      }
    }
  } catch (error) {
    out.status = out.status === 'FAIL' ? 'FAIL' : 'NOT TESTABLE';
    out.error = String(error?.message ?? error).replaceAll(String(snapshotPath ?? '\u0000'), '<internal-scroller fixture>');
  } finally {
    try {
      if (reader?._internalReader?._readAloudManager?.active || reader?._internalReader?._state?.readAloudState?.popupOpen) {
        reader._internalReader.toggleReadAloudPopup(false);
      }
    } catch {}
    try { const closed = reader?.close?.(); if (closed?.then) await closed; } catch {}
    const closeDeadline = Date.now() + 6000;
    while (Date.now() < closeDeadline && (Zotero.Reader?._readers ?? []).some(entry => itemIDs.includes(entry.itemID))) await sleep(100);
    try { if (parent?.eraseTx) await parent.eraseTx(); } catch { (out.restoreErrors ??= []).push('parent-item'); }
    for (const id of itemIDs) {
      try { const item = Zotero.Items.get(id); if (item?.eraseTx) await item.eraseTx(); } catch { (out.restoreErrors ??= []).push('attachment-' + id); }
      S.items = (S.items ?? []).filter(existing => existing !== id);
    }
    for (const key of ['readAloud.autoScrollMode', 'readAloud.defaultAutoScroll', 'readAloud.readingLine', 'highlight.word']) {
      try { restorePref(key, S.baseline.prefs[key]); } catch { (out.restoreErrors ??= []).push(key); }
    }
    const hostAfter = Zotero.getMainWindow();
    if (hostAfter.windowState !== 2) hostAfter.minimize();
    await sleep(150);
    const positions = JSON.parse(await Zotero.ZoteroTTS.diagnostics.position());
    out.cleanup = { fixtureGone: itemIDs.every(id => !Zotero.Items.get(id)), readers: (Zotero.Reader?._readers ?? []).filter(entry => itemIDs.includes(entry.itemID)).length,
      positions: positions.database?.rows ?? null, prefsRestored: (out.restoreErrors ?? []).length === 0, windowState: hostAfter.windowState };
  }
  return JSON.stringify(out);
})()
