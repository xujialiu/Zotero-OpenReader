(async () => {
  const {state:s, params:p} = Zotero.ZoteroTTSRun;
  const Z = Zotero, D = Z.ZoteroTTS.diagnostics, w = Z.getMainWindow();
  const r = Z.Reader._readers.find(r=>r.itemID===s.items.terms);
  const i = r._internalReader, m = i._readAloudManager, v = i._primaryView;
  const trace = [], probe = [];
  let displayed;
  if (!m.active || m.selectedVoiceID!==s.voice || JSON.parse(await D.engine()).volume!==0) throw Error("Invalid session");
  try {
    r._iframeWindow.document.notifyUserGestureActivation();
    m.play();
    const start = Date.now();
    while (Date.now()-start<11000) {
      if (m.selectedVoiceID!==s.voice) throw Error("Voice changed");
      const {audio,session:a} = JSON.parse(await D.engine()).readers.find(x=>x.itemID===r.itemID);
      const t = Date.now()-start;
      const helper = v._readAloud, state = helper.state, text = state.activeSegment?.text;
      if (!probe.length && a.playing || probe.length===1 && t-probe[0][0]>=500)
        probe.push([t,audio.state,a.playbackTime]);
      if (text && trace.at(-1)?.[1]!==text) trace.push([t,text,a.currentIndex,a.playbackTime,a.playing]);
      if (text==="A sheltered place for boats." && !displayed) {
        const range = v.toDisplayedRange(helper._resolveSegmentSelector(state));
        displayed = [range.toString(),range.getClientRects().length];
      }
      if (text==="Beacon" && a.playing) break;
      await Z.Promise.delay(65);
    }
    return JSON.stringify({probe,trace,displayed});
  } finally { m.pause(); }
})()
