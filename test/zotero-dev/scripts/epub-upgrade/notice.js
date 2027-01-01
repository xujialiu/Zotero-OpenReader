(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    { v, m, r } = b,
    w = Zotero.getMainWindow();
  await s.guard(b);
  w.focus();
  v._iframeWindow.focus();
  await s.wait(140);
  const native = b.saved();
  const stored = (await s.diag("position")).readers.find(x=>x.itemID===b.id).stored;
  s.check(
    !m.active && !v.getSelectionPosition() && stored?.value === b.old,
    "Idle saved target required",
  );
  const view = b.view(),
    out = {
      played: false,
      moved: false,
      changed: false,
      visible: false,
      expected: false,
      shown: null,
      hidden: null,
      samples: 0,
    };
  const tip = Components.classes[
    "@mozilla.org/text-input-processor;1"
  ].createInstance(Components.interfaces.nsITextInputProcessor);
  s.check(tip.beginInputTransactionForTests(w), "Input transaction");
  const shift = new w.KeyboardEvent("", {
      key: "Shift",
      code: "ShiftLeft",
      keyCode: 16,
    }),
    space = new w.KeyboardEvent("", { key: " ", code: "Space", keyCode: 32 });
  const now = () => w.performance.now(),
    begin = now();
  try {
    tip.keydown(shift);
    out.key = tip.keydown(space);
    tip.keyup(space);
    tip.keyup(shift);
    while (now() - begin < 10500) {
      const e = await b.engine(),
        a = e.session;
      out.samples++;
      out.moved ||= b.view() !== view;
      out.changed ||= b.saved() !== native && b.saved() !== b.old;
      out.played ||= a.playing || a.currentIndex != null || a.playbackTime > 0;
      if (m.selectedVoiceID && m.selectedVoiceID !== s.voice)
        throw Error("Unexpected voice");
      const node = r._iframeWindow.document.getElementById("ztts-speed-toast");
      if (node?.style.opacity === "1") {
        out.shown ??= now() - begin;
        const rect = node.getBoundingClientRect();
        out.visible ||=
          rect.width > 0 &&
          rect.height > 0 &&
          rect.right > 0 &&
          rect.bottom > 0 &&
          rect.top < r._iframeWindow.innerHeight &&
          rect.left < r._iframeWindow.innerWidth &&
          Number(r._iframeWindow.getComputedStyle(node).opacity) > 0;
        out.expected ||= node.textContent.includes(
          "Your position is unchanged. Select the passage and press Play.",
        );
      } else if (out.shown != null) {
        out.hidden ??= now() - begin;
        if (now() - begin - out.hidden > 350) break;
      }
      await s.wait(25);
    }
  } finally {
    if (m.active && !m.paused) m.pause();
  }
  out.same = (await s.diag("position")).readers.find(x=>x.itemID===b.id).stored?.value === b.old;
  out.duration = out.hidden == null ? null : out.hidden - out.shown;
  return JSON.stringify(out);
})();
