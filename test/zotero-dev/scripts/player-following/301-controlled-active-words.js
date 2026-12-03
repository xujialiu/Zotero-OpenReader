// Supplement to #301 after the natural audio clock was observed suspended.
// Drive the attached production follower with successive word indices from
// the real Kokoro response: manager._activeSegment/_activeTimestampIndex ->
// Zotero's _composeReadAloudStateSnapshot() -> the live view's
// setReadAloudState(). The follower and navigateToSelector are not replaced.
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
  const out = { status: 'NOT TESTABLE', naturalAudio: 'NOT TESTABLE', controlMethod: 'real provider timings -> Reader snapshot -> production DOM follower' };
  let parent = null, snapshot = null, reader = null, manager = null, article = null, originalArticleWidth = null, originalMaxWidth = null;
  let view = null, childDoc = null;
  const itemIDs = [];
  const restorePref = (key, saved) => {
    const name = P + key;
    if (!saved.userValue) {
      if (Services.prefs.prefHasUserValue(name)) Services.prefs.clearUserPref(name);
    } else if (saved.type === 32) Services.prefs.setStringPref(name, saved.value);
    else if (saved.type === 64) Services.prefs.setIntPref(name, saved.value);
    else if (saved.type === 128) Services.prefs.setBoolPref(name, saved.value);
  };
  const playerState = async index => {
    const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.pluginPlayer());
    return report.readers?.[index]?.state ?? null;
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
    parent.setField('title', 'Six-fix #301 controlled snapshot parent');
    await parent.saveTx();
    itemIDs.push(parent.id); S.items.push(parent.id);
    snapshot = await Zotero.Attachments.importSnapshotFromFile({
      file: snapshotPath,
      url: 'file://' + snapshotPath,
      title: 'Six-fix #301 controlled internal scroller',
      contentType: 'text/html',
      charset: 'utf-8',
      parentItemID: parent.id,
    });
    itemIDs.push(snapshot.id); S.items.push(snapshot.id);
    const ensured = await Zotero.SDT.ensure(snapshot.id, { isPriority: true });
    if (ensured !== true) throw new Error('Zotero.SDT.ensure did not prepare the real snapshot');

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
    view = waive(ir._primaryView);
    const viewWin = waive(view?._iframeWindow);
    const doc = waive(view?._iframeDocument);
    article = doc?.getElementById('article') ?? null;
    if (!viewWin || !article) throw new Error('internal scroller element was not found in the real snapshot');
    originalArticleWidth = article.style.width;
    originalMaxWidth = article.style.maxWidth;
    article.style.width = '12rem';
    article.style.maxWidth = 'none';
    article.scrollTop = 0;
    await sleep(100);
    const root = doc.documentElement;
    out.layout = {
      rootScrollHeight: root.scrollHeight, rootClientHeight: root.clientHeight,
      rootScrollWidth: root.scrollWidth, rootClientWidth: root.clientWidth, rootScrollY: viewWin.scrollY,
      articleClientHeight: article.clientHeight, articleScrollHeight: article.scrollHeight,
      articleScrollTopBefore: article.scrollTop, articleWidth: article.clientWidth,
      articleOverflowY: viewWin.getComputedStyle(article).overflowY,
    };
    if (article.scrollHeight <= article.clientHeight * 2 || root.scrollHeight > root.clientHeight + 1 || viewWin.scrollY !== 0) {
      throw new Error('constrained snapshot did not retain a viewport root and tall internal scroller');
    }

    const hostDoc = Components.utils.waiveXrays(reader._iframeWindow.document);
    const toggle = hostDoc.getElementById('ztts-player-toggle');
    if (!toggle) throw new Error('live Player toolbar button is missing');
    toggle.click();
    const opened = await waitFor(async () => {
      const report = JSON.parse(await Zotero.ZoteroTTS.diagnostics.pluginPlayer());
      const row = report.readers?.[readerIndex];
      return !!row?.open && !!row?.ready;
    }, 8000, 100);
    if (!opened) throw new Error('live Player did not open for the controlled snapshot');
    const frame = hostDoc.getElementById('ztts-player-frame');
    const childWin = frame?.contentWindow ? waive(frame.contentWindow) : null;
    childDoc = childWin?.document ?? null;
    if (!childDoc?.querySelector('.player')) throw new Error('live Player frame did not expose its document');
    const active = await waitFor(() => !!manager.active, 8000, 100);
    if (!active) throw new Error('local fixture reading did not start');
    if (!manager.paused) ir.toggleReadAloudPaused();
    await waitFor(() => !!manager.paused, 3000, 50);
    if (manager.selectedVoiceID !== voiceID) throw new Error('snapshot session did not use the listed free Kokoro voice');

    const source = waive(ir._readAloudSegments?.segments ?? []);
    const segmentSummaries = [];
    let segment = null, segmentIndex = -1, segmentText = '';
    for (let i = 0; i < (source?.length ?? 0); i++) {
      const candidate = waive(source[i]);
      const text = String(candidate?.text ?? '');
      const count = (text.match(/marker\d{3}/g) ?? []).length;
      segmentSummaries.push({ index: i, textLength: text.length, markers: count,
        first: text.match(/marker\d{3}/)?.[0] ?? null, last: text.match(/marker\d{3}/g)?.at(-1) ?? null });
      if (!segment && count >= 10) { segment = candidate; segmentIndex = i; segmentText = text; }
    }
    out.segmentSummaries = segmentSummaries;
    if (!segment) throw new Error('no snapshot Segment contained enough timed markers');

    const controller = waive(manager._controller);
    const rawTimings = waive(controller?.getTimestampsForSegment?.(segment) ?? []);
    const timings = [];
    for (let i = 0; i < (rawTimings?.length ?? 0); i++) timings.push(waive(rawTimings[i]));
    out.segment = { index: segmentIndex, textLength: segmentText.length, markerCount: (segmentText.match(/marker\d{3}/g) ?? []).length,
      timestampCount: timings.length,
      firstTimestamp: timings[0] ? { start: timings[0].start, end: timings[0].end, charStart: timings[0].charStart, charEnd: timings[0].charEnd } : null,
      lastTimestamp: timings.at(-1) ? { start: timings.at(-1).start, end: timings.at(-1).end, charStart: timings.at(-1).charStart, charEnd: timings.at(-1).charEnd } : null };
    if (!timings.length) throw new Error('actual Provider word timestamps were not available on the Engine controller');

    const articleText = String(article.textContent ?? '');
    const segmentOffset = articleText.indexOf(segmentText);
    if (segmentOffset < 0) throw new Error('reader Segment text could not be mapped into the rendered article');
    const nodes = [];
    const walker = doc.createTreeWalker(article, viewWin.NodeFilter.SHOW_TEXT);
    let textNode, total = 0;
    while ((textNode = walker.nextNode())) {
      const value = String(textNode.nodeValue ?? '');
      nodes.push({ node: textNode, start: total, end: total + value.length });
      total += value.length;
    }
    const rangeForOffsets = (start, end) => {
      const from = segmentOffset + start, to = segmentOffset + end;
      const startNode = nodes.find(item => from >= item.start && from <= item.end);
      const endNode = nodes.find(item => to >= item.start && to <= item.end);
      if (!startNode || !endNode) return null;
      const range = doc.createRange();
      range.setStart(startNode.node, from - startNode.start);
      range.setEnd(endNode.node, to - endNode.start);
      return range;
    };
    const timingWords = [];
    for (let i = 0; i < timings.length; i++) {
      const timing = timings[i];
      const word = segmentText.slice(timing.charStart, timing.charEnd).trim();
      if (!word) continue;
      const range = rangeForOffsets(timing.charStart, timing.charEnd);
      const rect = range?.getBoundingClientRect?.();
      if (!rect) continue;
      timingWords.push({ index: i, word, charStart: timing.charStart, charEnd: timing.charEnd,
        timeStart: timing.start, timeEnd: timing.end, rect: { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } });
    }
    const pair = (() => {
      for (let i = 0; i < timingWords.length - 1; i++) {
        const a = timingWords[i];
        for (let j = i + 1; j < Math.min(timingWords.length, i + 6); j++) {
          const b = timingWords[j];
          if (Math.abs(a.rect.top - b.rect.top) <= 1) return [a, b];
          if (b.rect.top > a.rect.top + 2) break;
        }
      }
      return null;
    })();
    const articleBox = article.getBoundingClientRect();
    const later = pair ? timingWords.find(word => word.index > pair[1].index && word.rect.top >= articleBox.bottom - 1)
      ?? timingWords.find(word => word.index > pair[1].index && word.rect.top > pair[0].rect.top + 1) : null;
    if (!pair || !later) throw new Error('actual timestamp list did not provide a same-line pair and later-line word');
    out.controlledTargets = { sameLine: pair.map(word => ({ index: word.index, word: word.word,
      charStart: word.charStart, rectTop: word.rect.top })), later: { index: later.index, word: later.word,
      charStart: later.charStart, initialRectTop: later.rect.top, initiallyBelowViewport: later.rect.top >= articleBox.bottom - 1 } };

    const originalSegment = manager._activeSegment;
    const originalIndex = manager._activeTimestampIndex;
    const push = async timingIndex => {
      manager._activeSegment = segment;
      manager._activeTimestampIndex = timingIndex;
      const snapshot = waive(ir._composeReadAloudStateSnapshot());
      if (!snapshot?.activeWordSourcePosition) throw new Error('Zotero snapshot did not compose an active word source position');
      snapshot.paused = false;
      await view.setReadAloudState(snapshot);
      await sleep(120);
      const word = timingWords.find(entry => entry.index === timingIndex);
      const range = word ? rangeForOffsets(word.charStart, word.charEnd) : null;
      const rect = range?.getBoundingClientRect?.();
      return { timingIndex, word: word?.word ?? null, charStart: word?.charStart ?? null,
        activeWordSourcePosition: !!snapshot.activeWordSourcePosition,
        articleScrollTop: article.scrollTop, rootScrollY: viewWin.scrollY,
        rect: rect ? { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right } : null };
    };
    const stateBefore = await playerState(readerIndex);
    const initialAutoRow = await autoRow(readerIndex);
    out.initialFollow = { player: stateBefore?.followMode, row: initialAutoRow, helperStateKeys: Object.keys(waive(view._readAloud?.state) ?? {}) };
    if (stateBefore?.followMode !== 'A' || initialAutoRow?.kind !== 'snapshot' || initialAutoRow?.patched !== true || initialAutoRow?.following !== true) {
      throw new Error('the production follower was not attached in automatic mode');
    }

    const sameFirst = await push(pair[0].index);
    const sameSecond = await push(pair[1].index);
    const sameLineStable = Math.abs(sameFirst.articleScrollTop - sameSecond.articleScrollTop) <= 1;
    const laterState = await push(later.index);
    const laterAfterScroll = await push(later.index); // settle through the same real follower path
    const scrollTrace = [];
    const settleDeadline = Date.now() + 1200;
    while (Date.now() < settleDeadline) {
      const range = rangeForOffsets(later.charStart, later.charEnd);
      const rect = range?.getBoundingClientRect?.();
      scrollTrace.push({ articleScrollTop: article.scrollTop, rootScrollY: viewWin.scrollY, wordTop: rect?.top ?? null });
      await sleep(100);
    }
    const finalLaterRange = rangeForOffsets(later.charStart, later.charEnd);
    const finalLaterRect = finalLaterRange?.getBoundingClientRect?.();
    const afterALast = await autoRow(readerIndex);
    const laterVisible = !!finalLaterRect && finalLaterRect.top >= article.getBoundingClientRect().top - 1
      && finalLaterRect.bottom <= article.getBoundingClientRect().bottom + 1;
    const internalMoved = article.scrollTop > sameSecond.articleScrollTop + 1;
    const rootStayed = Math.abs(viewWin.scrollY) <= 1;
    out.automaticControlled = { sameFirst, sameSecond, sameLineStable, laterState, laterAfterScroll,
      internalMoved, laterVisible, rootStayed, scrollTopAfter: article.scrollTop,
      finalWordRect: finalLaterRect ? { top: finalLaterRect.top, bottom: finalLaterRect.bottom } : null,
      scrollTrace, last: afterALast?.last ?? null,
      reasonIsElement: afterALast?.last?.reason === 'element' };

    childDoc.querySelector('.mode')?.click();
    const switchedM = await waitFor(async () => (await playerState(readerIndex))?.followMode === 'M', 3000, 50);
    const mStart = article.scrollTop;
    const nextA = Math.min(timings.length - 1, later.index + 1);
    const nextB = Math.min(timings.length - 1, later.index + 2);
    const mWord1 = await push(nextA);
    const mWord2 = await push(nextB);
    const rowM = await autoRow(readerIndex);
    out.manualControlled = { switchedM, playerMode: (await playerState(readerIndex))?.followMode,
      rowFollowing: rowM?.following, scrollTopAtEntry: mStart, words: [mWord1, mWord2],
      articleStill: Math.abs(mWord1.articleScrollTop - mStart) <= 1 && Math.abs(mWord2.articleScrollTop - mStart) <= 1,
      rootStill: Math.abs(mWord1.rootScrollY) <= 1 && Math.abs(mWord2.rootScrollY) <= 1 };

    manager._activeSegment = originalSegment;
    manager._activeTimestampIndex = originalIndex;
    out.controlledDrive = 'Set the manager active Segment/timestamp index from the real Controller.getTimestampsForSegment array, compose with Zotero _composeReadAloudStateSnapshot(), then call the live view.setReadAloudState(); dom-follow and navigateToSelector remained installed.';
    out.naturalAudio = 'NOT TESTABLE: AudioContext was suspended at playbackTime 0 in the preceding live pass.';
    out.status = internalMoved && laterVisible && rootStayed && sameLineStable && out.automaticControlled.reasonIsElement
      && switchedM && rowM?.following === false && out.manualControlled.articleStill && out.manualControlled.rootStill ? 'PASS' : 'FAIL';
  } catch (error) {
    out.status = out.status === 'FAIL' ? 'FAIL' : 'NOT TESTABLE';
    out.error = String(error?.message ?? error).replaceAll(String(snapshotPath ?? '\u0000'), '<internal-scroller fixture>');
  } finally {
    try { if (article && originalArticleWidth !== null) article.style.width = originalArticleWidth; } catch {}
    try { if (article && originalMaxWidth !== null) article.style.maxWidth = originalMaxWidth; } catch {}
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
