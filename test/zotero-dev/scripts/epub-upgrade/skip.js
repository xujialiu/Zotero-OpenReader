(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    b = s.items[p.book],
    { m } = b;
  await s.guard(b);
  s.check(m.paused, "Pause first");
  const before = await b.engine(),
    trace = [];
  for (let n = 0; n < Number(p.action); n++) {
    m.skipBack("sentence");
    for (let j = 0; j < 14; j++) {
      await s.wait(45);
      const e = await b.engine();
      s.check(!e.session.playing && m.paused, "Skip started audio");
      if (trace.at(-1) !== e.session.position) trace.push(e.session.position);
    }
  }
  const e = await b.engine();
  return JSON.stringify({
    before: before.session.position,
    trace,
    paused: m.paused,
    clock: e.session.playbackTime === before.session.playbackTime,
    activeMatches: m.activeSegment?.sourcePosition?.value === b.saved(),
    intro: b.saved() === b.old,
  });
})();
