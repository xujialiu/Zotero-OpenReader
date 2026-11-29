(async () => {
  const state = Zotero.ZoteroTTSRun.state;
  const r = (Zotero.Reader._readers || []).find((x) => x.itemID === state.fixtureItemID);
  const ir = r._internalReader;
  const doc = r._iframeWindow.document;
  const out = { before: { markers: Zotero.Prefs.get("zotero-tts.readAloud.skipEpubFootnoteMarkers"), notes: Zotero.Prefs.get("zotero-tts.readAloud.skipEpubFootnotes"), active: !!ir._readAloudManager.active, paused: !!ir._readAloudManager.paused, segments: ir._readAloudSegments?.segments?.length || 0, frameHidden: doc.getElementById("ztts-player-frame")?.hidden, popup: !!doc.querySelector(".read-aloud-popup") } };
  let win = Services.wm.getMostRecentWindow("zotero:pref");
  if (!win) {
    await Zotero.Utilities.Internal.openPreferences("zotero-tts@xujialiu.top");
    const t0 = Date.now();
    while (Date.now() - t0 < 1e4) {
      win = Services.wm.getMostRecentWindow("zotero:pref");
      if (win?.document?.querySelector(".ztts-pane")) break;
      await new Promise((res) => setTimeout(res, 100));
    }
  }
  if (!win) throw new Error("settings pane did not open");
  await win.Zotero_Preferences.navigateToPane("zotero-tts-pane");
  const docp = win.document;
  const box = docp.getElementById(Zotero.ZoteroTTSRun.params.guardRow);
  if (!box) throw new Error("guarded checkbox missing");
  box.click();
  await new Promise((res) => setTimeout(res, 500));
  const dialog = docp.querySelector("#ztts-notice") || docp.querySelector("dialog[open]");
  if (!dialog) throw new Error("guard dialog did not appear");
  const confirm = Array.from(dialog.querySelectorAll("button")).find((b) => /close and continue/i.test(b.textContent || ""));
  if (!confirm) throw new Error("close-and-continue button not found");
  confirm.click();
  await new Promise((res) => setTimeout(res, 1500));
  const dialogAfter = docp.querySelector("#ztts-notice") || docp.querySelector("dialog[open]");
  out.after = { markers: Zotero.Prefs.get("zotero-tts.readAloud.skipEpubFootnoteMarkers"), notes: Zotero.Prefs.get("zotero-tts.readAloud.skipEpubFootnotes"), boxChecked: box.checked, dialogStillOpen: !!dialogAfter, playerActive: !!ir._readAloudManager.active, playerPaused: !!ir._readAloudManager.paused, segments: ir._readAloudSegments?.segments?.length || 0, frameHidden: doc.getElementById("ztts-player-frame")?.hidden, popup: !!doc.querySelector(".read-aloud-popup"), settingsWindowOpen: !!Services.wm.getMostRecentWindow("zotero:pref") };
  return JSON.stringify(out, null, 1);
})();
