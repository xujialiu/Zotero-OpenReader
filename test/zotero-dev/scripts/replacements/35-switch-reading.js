// Items 8 and 18. Start with the plain sentence on the muted fake voice.
// Enable the global list while playing and the document list while paused.
(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const fx = state.fixture;
  const diag = Zotero.ZoteroTTS.diagnostics;
  const P = 'extensions.zotero.zotero-tts.';
  const reader = Zotero.Reader._readers[fx.readerIndex];
  const m = Components.utils.waiveXrays(reader._internalReader._readAloudManager);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const engine = async () => JSON.parse(await diag.engine()).readers[fx.readerIndex];
  const report = () => JSON.parse(diag.replacements()).readers[fx.readerIndex];
  if (!m.active || reader.itemID !== fx.itemID || m.selectedVoiceID !== 'local::af_bella'
      || Services.prefs.getIntPref(P + 'readAloud.volume') !== 0 || JSON.parse(await diag.positionSync()).folder) {
    throw new Error('Expected muted fixture session with the loopback voice and WebDAV off');
  }
  const set = (scope, enabled) => Services.prefs.setBoolPref(P + 'readAloud.' + scope + 'ReplacementsEnabled', enabled);
  const row = readAs => ({ mode: 'exact', matchCase: true, text: 'IL-6', readAs });
  const requests = async () => (await IOUtils.readUTF8(state.session.logPath)).trim().split('\n')
    .map(line => JSON.parse(line).input).filter(Boolean);
  const outcome = async (since, committed) => {
    const end = Date.now() + 3500;
    do {
      const { lastEdit: edit, held } = report();
      if (edit?.at >= since && (!committed || edit.report.stage === 'committed')) {
        return { outcome: edit.outcome, changed: edit.changed, stage: edit.report.stage, kind: edit.report.last?.kind, held: held[1] };
      }
      await wait(50);
    } while (Date.now() < end);
    throw new Error('No fresh refresh in the expected stage: ' + JSON.stringify(report().lastEdit));
  };
  const out = {};
  try {
    if (!m.paused) m.pause();
    set('document', false);
    set('global', false);
    await wait(280);
    Services.prefs.setStringPref(P + 'readAloud.replacements', JSON.stringify([row('interleukin six')]));
    Services.prefs.setStringPref(P + 'documentReplacements.user/' + fx.key,
      JSON.stringify({ rows: [row('interleukin number six')], ts: Date.now() }));
    Services.prefs.setStringPref(P + 'documentReplacementsChanged', String(Date.now()));
    await wait(150);
    m.repositionTo(0);
    await wait(250);
    const before = await engine();
    await wait(500);
    const after = await engine();
    out.audio = [after.audio?.state, before.session?.playbackTime, after.session?.playbackTime];
    if (after.audio?.state !== 'running' || !(out.audio[2] > out.audio[1])) throw new Error('Audio did not advance');
    m.repositionTo(1);
    await wait(150);
    out.plain = report().held[1];
    const n = (await requests()).length;
    const playing = Date.now();
    set('global', true);
    out.playing = await outcome(playing, true);
    m.pause();
    await wait(400);
    out.paused = m.paused;
    const paused = Date.now();
    set('document', true);
    out.pending = await outcome(paused, false);
    await wait(300);
    out.stillPaused = m.paused;
    m.repositionTo(1);
    out.resumed = await outcome(paused, true);
    await wait(250);
    out.spoken = report().held[1];
    out.requests = (await requests()).slice(n);
  } catch (e) { out.error = String(e); }
  finally { if (m.active && !m.paused) m.pause(); }
  return JSON.stringify(out);
})()
