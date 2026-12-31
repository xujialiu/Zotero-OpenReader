(async () => {
  const { state, params: p } = Zotero.ZoteroTTSRun,
    s = state.highlightCase,
    { check, wait, pause, diag } = s;
  const w = Zotero.getMainWindow(),
    r = s.reader(),
    i = Cu.waiveXrays(r._internalReader),
    v = i._primaryView,
    m = i._readAloudManager;
  const gesture = () => r._iframeWindow.document.notifyUserGestureActivation();
  const norm = (x) =>
    String(x ?? '')
      .replace(/\s+/g, ' ')
      .trim();
  const o = { phase: p.phase },
    end = (x) => x?.value?.match(/\/\d+:\d+(?=\)$)/)?.[0];
  let undo;
  try {
    if (!s.unbind) s.rebind();
    check(s.safe() && s.same() && !i._state.loggedIn && !m.active, 'unsafe');
    w.restore();
    await wait(() => v.initialized && v.flowMode && v.iframeWindow.innerHeight > 0);
    await i._loadSDT();
    const catalog = JSON.parse(JSON.stringify((await m._options.remoteInterface.getVoices()).voices));
    check(
      String(Object.values(catalog).flatMap((rows) => rows.flatMap((row) => Object.keys(row.voices)))) ===
        s.voice.id,
      'catalog',
    );
    s.flow ??= v.flowMode;
    if (v.flowMode !== 'scrolled') await v.setFlowMode('scrolled');
    await wait(() => v.flowMode === 'scrolled' && v.iframeDocument.body.getBoundingClientRect().height > 0);
    gesture();
    i.toggleReadAloudPopup(true);
    await wait(() => m.active && i._readAloudSegments?.segments?.length && m._controller, 7000, 15);
    if (!m.paused) m.togglePaused();
    check(m.selectedVoiceID === s.voice.id && s.safe(), 'voice');
    await pause(300);
    const list = Array.from(i._readAloudSegments.segments),
      idx = list.findIndex((x) => x.text.startsWith(p.prefix)),
      seg = list[idx];
    check(idx > 0, 'target');
    o.source = end(seg.sourcePosition);
    m.setSpeed(1, false);
    const play = () => {
      gesture();
      if (m.paused) m.togglePaused();
    };
    const clock = async () => {
      const a = (await diag('engine')).readers[0];
      return [a.audio.state, a.session.playbackTime];
    };
    m.repositionTo(idx - 1);
    await pause(300);
    play();
    await wait(() => m.activeTimestamp, 5500, 15);
    const a = await clock();
    await pause(500);
    o.clock = [a, await clock()];
    check(o.clock.every((c) => c[0] === 'running') && o.clock[1][1] > a[1], 'clock');
    if (!m.paused) m.togglePaused();
    // Observe the actual nested plugin frames while resolving this segment.
    const helper = v._readAloud,
      key = '_resolveSegmentSelector',
      prev = Object.getOwnPropertyDescriptor(helper, key),
      resolve = helper[key];
    const hook = Cu.exportFunction(function (raw) {
      const x = Cu.waiveXrays(raw),
        answer = Reflect.apply(resolve, helper, [x]);
      if (x?.activeSegment === seg && m.activeTimestamp?.charStart === p.start) {
        const lines = [];
        for (let f = Components.stack; f; f = f.caller)
          if (f.filename?.includes('zotero-tts.js')) lines.push(f.lineNumber);
        // Follow can resolve from attempt() or from the delegated Highlight.
        const count = lines.filter((line) => line === p.followLine || line === p.followLine - 1).length;
        if (count > (o.follow ?? 0)) {
          o.follow = count;
          o.stack = lines;
        }
        if (lines.includes(p.followLine)) o.delegated = lines;
      }
      return answer;
    }, helper);
    helper[key] = hook;
    undo = () => {
      if (prev) Object.defineProperty(helper, key, prev);
      else delete helper[key];
      o.restored = helper[key] === resolve;
    };
    m.repositionTo(idx - 1);
    await pause(305);
    play();
    await wait(() => m.activeSegment === seg && m.activeTimestamp, 10000, 12);
    const keys = ['ZoteroTTSSentenceHead', 'ReadAloudActiveSegment', 'ZoteroTTSSentenceTail'];
    const range = (k) => (v._spotlights.get(k) ? v.toDisplayedRange(v._spotlights.get(k)) : null);
    const seen = new Set(),
      until = Date.now() + 12500;
    o.words = o.sentence = 0;
    while (m.activeSegment === seg && Date.now() < until) {
      const t = m.activeTimestamp;
      if (!t || seen.has(t.charStart)) {
        await pause(12);
        continue;
      }
      await pause(75);
      if (m.activeSegment !== seg || m.activeTimestamp?.charStart !== t.charStart) continue;
      seen.add(t.charStart);
      const ranges = keys.map(range),
        pieces = ranges.map(norm);
      const fills = Array.from(v._annotationRenderRootEl.querySelectorAll('g[fill] path'))
        .filter((el) => el.getBBox().width > 0)
        .map((el) => el.parentNode.getAttribute('fill').toLowerCase());
      if (fills.includes('#ff000080') && pieces[1] === norm(seg.text.slice(t.charStart, t.charEnd)))
        o.words++;
      if (fills.includes('#00ff0033') && norm(ranges.join('')) === seg.text) o.sentence++;
      if (t.charStart !== p.start) continue;
      o.at = [t.charStart, t.charEnd];
      o.lengths = pieces.map((x) => x.length);
      o.fills = [...new Set(fills)];
      o.colors = keys.map((k) => v._getSpotlightColor(k));
      o.display = end(helper[key](helper.state));
      const rect = ranges[1].getBoundingClientRect();
      o.visible = rect.width > 0 && rect.top >= 0 && rect.bottom <= v.iframeWindow.innerHeight;
      o.scroll = v.iframeWindow.scrollY;
      const {
        patched,
        activeWordTimestamp,
        primaryShown,
        state: { waiting },
      } = (await diag('highlight'))[0].views[0];
      o.view = { patched, activeWordTimestamp, primaryShown, waiting };
      check(m.activeTimestamp?.charStart === p.start && s.same(), 'frame');
      const shot = await w.browsingContext.currentWindowGlobal.drawSnapshot(
        new w.DOMRect(0, 0, w.innerWidth, w.innerHeight),
        1,
        'white',
      );
      const canvas = new w.OffscreenCanvas(shot.width, shot.height);
      canvas.getContext('2d').drawImage(shot, 0, 0);
      shot.close();
      await IOUtils.write(
        PathUtils.join(p.tmpDir, 'upgrade-' + p.phase + '.png'),
        new Uint8Array(await (await canvas.convertToBlob()).arrayBuffer()),
      );
    }
    o.count = seen.size;
    o.same = s.same();
    o.safe = s.safe();

    o.ok =
      o.same &&
      o.safe &&
      o.visible &&
      o.at[1] === p.end &&
      o.view.patched &&
      o.view.activeWordTimestamp === 'real' &&
      String(o.lengths) === String(p.lengths) &&
      [o.count, o.words, o.sentence].every((x) => x === p.n) &&
      o.follow === 1;
  } catch (e) {
    o.error = e.name;
    o.line = e.lineNumber;
  } finally {
    undo?.();
    if (m.active && !m.paused) m.togglePaused();
    w.minimize();
  }
  return JSON.stringify(o);
})();
