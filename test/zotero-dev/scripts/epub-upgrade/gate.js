(async () => {
  const { state: s, params: p } = Zotero.ZoteroTTSRun,
    Z = Zotero;
  const a = await s.diag("startup"),
    sync = await s.diag("positionSync");
  const out = {
    ok: a.steps.every((x) => x.ok),
    steps: a.steps.length,
    failed: a.failed,
    folder: sync.folder,
    volume: (await s.diag("engine")).volume,
    tiers: ["system", "zotero-standard", "zotero-premium"].map((k) =>
      Z.Prefs.get("zotero-tts." + k + ".enabled"),
    ),
    tabs: {},
  };
  const log = await Z.Debug.get();
  const requests = log
    .split("\n")
    .filter((x) => x.includes("[zotero-tts] system:")).length;
  if (p.action === "before") s.requests = requests;
  out.delta = requests - s.requests;
  for (const name of p.book.split(",")) {
    const b = s.items[name],
      e = await b.engine();
    const W = (x) => x && Components.utils.waiveXrays(x);
    out.tabs[name] = [
      Z.Reader._readers.find((x) => x.itemID === b.id)?._internalReader === b.i,
      b.m.active,
      b.m.paused,
      b.anchor === b.view(),
      b.saved() === b.old,
      e.session.playing,
      e.session.playbackTime,
      e.stats.started,
      e.stats.adopted,
      e.controller,
      W(b.i._readAloudManager) === W(b.m),
      W(b.i._sdt) === W(b.pack),
      W(b.i._readAloudSegments) === W(b.collection),
    ];
  }
  return JSON.stringify(out);
})();
