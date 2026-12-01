// Item 6 (#282), run in the disposable reader after fixture and voice setup.
(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const f = state.z282;
  const out = {};
  const set = (name, val) => Services.prefs.setBoolPref('extensions.zotero.zotero-tts.readAloud.' + name, val);
  const openAndSpeak = async (label, markers, notes) => {
    set('skipEpubFootnoteMarkers', markers);
    set('skipEpubFootnotes', notes);
    const win = Zotero.getMainWindow();
    if (win.windowState === 2) { win.restore(); await new Promise((r) => setTimeout(r, 700)); }
    const mPrev = Components.utils.waiveXrays(((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)?._internalReader?._readAloudManager));
    if (mPrev && mPrev.active) { ((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)._internalReader).toggleReadAloudPopup(false); await new Promise((r) => setTimeout(r, 1200)); }
    const rr = (Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID);
    rr._internalReader.startReadAloudAtPosition();
    const t0 = Date.now();
    while (Date.now() - t0 < 10000) {
      const m = Components.utils.waiveXrays(((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)?._internalReader?._readAloudManager));
      if (m && m.active && m.segments) break;
      await new Promise((r) => setTimeout(r, 200));
    }
    await new Promise((r) => setTimeout(r, 800));
    const mgr = Components.utils.waiveXrays(((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)?._internalReader?._readAloudManager));
    const iface = ((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)?._internalReader)._readAloudRemoteInterface;
    const voice = Components.utils.waiveXrays(mgr._voice);
    const segs = Components.utils.waiveXrays(mgr.segments || []);
    const record = { label, active: !!(mgr && mgr.active), count: segs.length, segments: [], speech: [], prep: null };
    for (let i = 0; i < segs.length; i++) {
      const s = Components.utils.waiveXrays(segs[i]);
      record.segments.push({ index: i, text: String(s.text ?? '').slice(0, 160) });
      if (i < 3) {
        try { const r = await iface.getAudio(s, voice, { held: false }); record.speech.push({ index: i, speechText: r.speechText ?? null, audio: r.audio ? r.audio.size : null }); }
        catch (e) { record.speech.push({ index: i, error: String(e && e.message ? e.message : e).slice(0, 120) }); }
      }
    }
    const prep = JSON.parse(Zotero.ZoteroTTS.diagnostics.segmentPreparation());
    const mine = (prep.readers || []).find((r) => r.itemID === f.itemID);
    record.prep = mine ? mine.state : null;
    const irNow = ((Zotero.Reader._readers || []).find((r) => r.itemID === f.itemID)?._internalReader);
    try { irNow.toggleReadAloudPopup(false); } catch {}
    await new Promise((r) => setTimeout(r, 900));
    win.minimize();
    await new Promise((r) => setTimeout(r, 300));
    return record;
  };
  out.bothOff = await openAndSpeak('both-off', false, false);
  out.markersOnly = await openAndSpeak('markers-only', true, false);
  out.notesOnly = await openAndSpeak('notes-only', false, true);
  out.bothOn = await openAndSpeak('both-on', true, true);
  return JSON.stringify(out, null, 1);
})()
