(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    { i, m, r, v } = b,
    w = Zotero.getMainWindow();
  const [mode, count] = p.action.split("-"),
    out = { starts: [], events: [] };
  await s.guard(b);
  const norm = (t) => t?.replace(/\s+/g, " ").trim();
  const rects = (range) => {
    if (!range) return null;
    const a = range.getClientRects(),
      res = [];
    for (let j = 0; j < a.length; j++) {
      const x = a[j];
      if (
        x.width &&
        x.height &&
        x.left < v._iframeWindow.innerWidth &&
        x.right > 0 &&
        x.top < v._iframeWindow.innerHeight &&
        x.bottom > 0
      )
        res.push([x.x, x.y, x.width, x.height]);
    }
    return res;
  };
  const measure = (j) => {
    const seg = b.list()[j],
      mark = v._spotlights.get("ReadAloudActiveSegment");
    const range = v.toDisplayedRange(seg.sourcePosition),
      spot = mark && v.toDisplayedRange(mark);
    const paths = v._annotationShadowRoot.querySelectorAll("g[fill] path"),
      svg = [];
    for (let n = 0; n < paths.length; n++) {
      let a = paths[n].getBoundingClientRect();
      svg.push([a.x, a.y, a.width, a.height]);
    }
    return {
      j,
      active:
        m.activeSegment?.sourcePosition?.value === seg.sourcePosition.value,
      source: norm(range?.toString()) === norm(seg.text),
      range: rects(range),
      mark: norm(spot?.toString()) === norm(seg.text),
      visible: rects(spot),
      svg,
    };
  };
  let last,
    hit = 0;
  try {
    if (mode === "key") {
      w.focus();
      v._iframeWindow.focus();
      await s.wait(120);
      s.check(!m.active && !v.getSelectionPosition(), "Not idle");
    }
    out.before = [
      m.active,
      m.paused,
      !!v.getSelectionPosition(),
      b.saved() === b.old,
      b.view(),
    ];
    const begin = Date.now();
    if (mode === "play") {
      r._iframeWindow.document.notifyUserGestureActivation();
      s.check(s.button(b), "Missing Play");
      s.button(b).click();
    } else {
      const t = Components.classes[
        "@mozilla.org/text-input-processor;1"
      ].createInstance(Components.interfaces.nsITextInputProcessor);
      s.check(t.beginInputTransactionForTests(w), "Input transaction");
      const sh = new w.KeyboardEvent("", {
          key: "Shift",
          code: "ShiftLeft",
          keyCode: 16,
        }),
        sp = new w.KeyboardEvent("", { key: " ", code: "Space", keyCode: 32 });
      t.keydown(sh);
      out.key = t.keydown(sp);
      t.keyup(sp);
      t.keyup(sh);
    }
    while (Date.now() - begin < 20500) {
      const e = await b.engine(),
        a = e.session,
        j = a.currentIndex;
      if (m.selectedVoiceID && m.selectedVoiceID !== s.voice)
        throw Error("Unexpected voice");
      const state = [
        a.position,
        j,
        a.waitingIndex,
        a.playing,
        b.view(),
        b.saved(),
      ];
      if (JSON.stringify(state) !== last) {
        out.events.push([Date.now() - begin, ...state]);
        last = JSON.stringify(state);
      }
      if (a.error) throw Error(JSON.stringify(a.error));
      if (a.playing && j != null && out.starts.at(-1)?.j !== j) {
        hit = Date.now();
        out.starts.push({
          j,
          elapsed: hit - begin,
          time: a.playbackTime,
          position: a.position,
          paused: a.paused,
          controller: e.controller,
          stats: e.stats,
          audio: e.audio.state,
          voice: m.selectedVoiceID === s.voice,
        });
      }
      const current = out.starts.at(-1);
      if (
        current &&
        a.playing &&
        j === current.j &&
        Date.now() - hit > 260 &&
        !current.measure
      ) {
        current.running = e.audio.state;
        current.advance = a.playbackTime - current.time;
        current.measure = measure(j);
        if (out.starts.length >= Number(count)) break;
      }
      await s.wait(30);
    }
  } catch (e) {
    out.error = String(e);
    out.stack = e.stack;
  } finally {
    if (!m.paused) m.pause();
  }
  const end = await b.engine();
  await s.wait(510);
  out.stopped =
    m.paused &&
    (await b.engine()).session.playbackTime === end.session.playbackTime;
  out.count = b.list()?.length;
  const waive = (x) => x && Components.utils.waiveXrays(x);
  out.sameReader = waive(b.r._internalReader) === waive(i);
  out.sameManager = waive(i._readAloudManager) === waive(m);
  out.analysisChanged = waive(i._sdt) !== waive(b.pack);
  out.newList = waive(i._readAloudSegments) !== waive(b.collection);
  out.installed = waive(m.segments) === waive(b.list());
  out.mapper = !!i._sdt?.mapper;
  if (out.count && out.starts.length) {
    const first = out.starts[0].j;
    out.sameIntro = b.list()[first]?.sourcePosition?.value === b.old;
    if (b.definition && out.count > 100 && out.newList) {
      const term = out.starts.find(
        (x) => b.list()[x.j].text.trim() === b.terms[0],
      );
      if (term) {
        out.definition =
          norm(b.list()[term.j + 1]?.text) === norm(b.definition);
        out.nextTerm = norm(b.list()[term.j + 2]?.text) === norm(b.terms[1]);
      }
    }
    out.zeroSaved = out.events.some(
      (row) => row[6] && row[6] === b.list()[0].sourcePosition?.value,
    );
    out.startView = out.events.some(
      (row) =>
        row[5] &&
        row[5].split("!")[0] ===
          b.list()[0].sourcePosition?.value?.split("!")[0],
    );
    out.firstSaved = out.events.find((row) => row[6] && row[6] !== b.old)?.[6];
    out.firstTarget = b.list()[first].sourcePosition?.value;
    if (out.count === 34)
      out.east = Array.from({ length: 8 }, (_, k) => b.list()[17 + k].text);
  }
  out.saved = b.saved();
  out.active = m.activeSegment?.sourcePosition?.value;
  if (b.old && b.list())
    out.lookup = i._findReadAloudStartIndex(
      b.list(),
      Components.utils.cloneInto(b.selector, r._iframeWindow),
    );
  b.starts.push(...out.starts.map((x) => x.j));
  return JSON.stringify(out);
})();
