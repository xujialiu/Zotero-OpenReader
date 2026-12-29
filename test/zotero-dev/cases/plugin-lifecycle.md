[Checklist index](../README.md) · [Scripts](../scripts/plugin-lifecycle/README.md)

## Install, in-place reinstall and reload

What an install, an in-place reinstall with a tab open and a plugin
reload leave behind. Item 5.7's reload is the last thing a pass drives.

Items 1.1, 5.6 and 5.7 of the checklist, under their original numbers,
and 5.9–5.16, added after the split.

### 1.1

1. **Install and startup.** As in the baseline; after an in-place
   install no `can't access dead object` in the debug store (issue #5),
   the log `[zotero-tts] stopped` before `[zotero-tts] started`.

### 5.6

6. **In-place reinstall with a tab open** (the path an update takes):
   the log `stopped` (observers unregistered, `Closing database`,
   `Database closed`) before `started`; `startup()` all ok; no
   dead-object error; the store `open`, `swept 0`, the
   fixture's row intact; the pane re-registered once, no `Pane with ID`
   error. **Since 1.10.3 the open tab is handed the new instance's
   interface** (issue #38, `src/read-aloud/interface-redelivery.ts`):
   its popup reopened lists the plugin's voices from the new instance
   and the System voices still work — proved by the log line
   `redelivered the Read Aloud interface to N open reader(s); rebuilt M
   voice list(s)` and by `patches().interfaces` (`hijacked`,
   `slotsPresent`, `slotsCurrent` all true for every open reader;
   2026-09-06: 2267 voices = zotero 1480 + azure 691 + local 68 + openai
   28, and `diagnostics.systemProvider()` with no argument lists 9
   voices with `voicesError` null, no provider switch needed); before
   the fix `system: listing
   voices failed: System voices are not available on this platform.`
   was the sign of the old instance answering. The highlight
   re-attaches only if the tab's pages are rendered at that instant — a
   background tab's canvases are discarded by pdf.js and come back when
   shown; not a fault.

### 5.9

9. **An in-place reinstall with a half-closed reader window listed**
   (issue #143, 1.14.4-beta7). Open a PDF fixture in a reader window
   (`Zotero.Reader.open(itemID, null, { openInWindow: true })`), wait for
   its `_internalReader`, and close it with `reader._window.close()`, the
   script path that skips Zotero's `reader.close()`. The entry stays in
   `Zotero.Reader._readers`: `_window.closed` true, and
   `Components.utils.isDeadWrapper` true for both its `_internalReader`
   and its `_iframeWindow` (2026-09-25). Open a second fixture as a tab,
   so that a live reader is listed after it, and select it so that its
   pages render. Then reinstall the build in place:
   - `startup()` all `ok`, `failed: []`, the bare `[zotero-tts] started`;
     no `can't access dead object` in the debug log from the reinstall's
     `stopped` on. While the entry stays listed, Zotero's own session
     save logs one now and then (`chrome://zotero/content/xpcom/reader.js`,
     no stack; three in the eight minutes before the splice on
     2026-09-25). That error is Zotero's, not the plugin's.
   - `highlight()`, `autoScroll()`, `sentenceInView()`, `skippedLines()`,
     `textSettings()` and `playerVoiceList()` each answer with one row per
     listed reader: `{ "gone": true }` for the closed window's, and for
     the tab an object that is neither that nor an error's text.
   - With the fixed build running and the window still listed (issue
     #218), call `voiceSwitch()`, `providerTiers()`, `highlightLevels()`
     and `highlightKey()`. Each returns the gone row and the live row in
     their listed order, with the live index preserved in `voiceSwitch`.
     A voice step addressed to the gone index leaves the live voice alone.
     Change Global speed and step the voice on the live fixture using
     only free local voices. With a listed Document voice, press Shift+Space
     on the live reader and check the start attempt for dead-object errors
     from `takeOver`. Record whether the manager activated.
     Check that the live reader responds and that
     none of these operations logs a plugin dead-object error. Reinstall
     the fixed build over itself. Include shutdown **before** the stopped
     message when checking for plugin errors, and confirm clean startup.
     Restore speed and voice along with the fixtures.
   - The tab listed after the gone reader is attached: `liveVoiceList()`
     gives it a non-null entry, and the gone reader `null`; `highlight()`
     shows its PDF view `patched: true` (only if its pages are rendered,
     as 5.6 says).
   - A fixture tab opened after the reinstall is attached through the
     `renderToolbar` listener: `pluginPlayer()` lists it with `failed:
     null`; its document holds `#ztts-player-toggle` and
     `#ztts-player-style` before any open; the plugin's button opens the
     Player (`open: true`), and `.read-aloud-popup` reads computed
     `display: none`. Shift+Space, a plugin key, opens the Player there
     too: in 216 ms on an idle reader, and 11.9 s once on a reader
     loading its first voice list (2026-09-25).

   Before the fix (1.14.4-beta6, 2026-09-24), `failed` named Read Aloud
   memory, highlight colors, sentence in view, live voice choices, voice
   switching and Read Aloud shortcuts, and the six diagnostics threw
   `can't access dead object`. Cleanup: only a restart or
   `Zotero.Reader._readers.splice(i, 1)` removes the entry (the one whose
   `_window.closed` is true), and Zotero's own `Reader.open()` fails for
   that item until then. Splice it, then close the tabs and erase the
   fixtures as in 3.26.

### 5.7

7. **One reload, last of all** (`zotero_plugin_reload`, issue #28): after
   it `Zotero.ZoteroTTS` an object, `Zotero.ZoteroTTSPendingShutdown`
   undefined, `startup()` all ok, `stopped` before `started`, the pane
   once, and the push probe (a setter on `_getReadAloudRemoteInterface`,
   a reader pushed and spliced) seeing **one** assignment. Nothing else
   is driven after a reload — restore everything before it. **A reload
   no longer costs the plugin's strings** (issue #64, 1.11.2): Zotero's
   `onDisabled` tail still unregisters the locales the concurrent
   `onEnabling` registered — the log shows `stopped (reason 4)` *after*
   `Calling bootstrap method 'startup' … ADDON_ENABLE` — but the plugin's
   own source carries the file. After the reload
   `diagnostics.l10n().sample` still reads `Voice browser`, `source` is
   true, and `registry` → `{locale: "en-US", shared: "missing", own:
   "present", bundles: 1}`: Zotero's copy gone (the shared source's
   other plugins keep theirs, `zoteroif_preferences.ftl` `present`), ours
   there; `shared: "present"` instead means the race did not happen in
   that reload — reload once more. The log has `own strings source
   registered` (not `replaced`) after `stopped (reason 4)`; the errors
   have no `Missing resource in locale en-US: zotero-tts.ftl` and no
   `translateFragment() failed` (`Missing resource in locale
   en-AU/en-NZ/en-CA: browser/menubar.ftl` is Zotero's own fallback
   chain, not this). Then the settings window, opened on the pane after
   the reload: `diagnostics.l10n().pane` → `{elements: 110, blank: [],
   questionless: []}`, the four provider switches' `label` reading
   `Enable` / `Disable` (they carry no `data-l10n-id`; ui/provider-rows.ts
   paints them through `t()`), and Zotero's own Advanced and Cite panes,
   navigated to in that same window afterwards, 0 blank `[data-l10n-id]`
   elements each — the window's one `document.l10n` lists the file, and
   a listed resource missing empties every pane loaded after ours
   (1.11.1 and earlier lost the strings on 2 of 2 reloads on Windows; the
   fix measured 2026-09-06 on macOS, 1.11.2-beta2). `shared` stays
   `missing` for the rest of the session — nothing can re-register into
   Zotero's source — until a restart or an in-place install, which ends
   the run as before and reads `{shared: "present", own: "present",
   bundles: 2}` again.

### 5.10

10. **Update during initial Document analysis** (#519). In the isolated
    profile use a fixture reader and a controlled Voice with synthetic
    audio. Keep WebDAV off and intercept all speech locally. Hold the
    reader's first Document analysis result. Select the fixture's last
    readable sentence, unique and uncached in each run, and start there.
    Verify an active manager with a target, no controller and zero
    submissions. Reinstall in place. Release the
    result during the gap between instances and, in a separate run, after
    startup. Confirm the actual delivery order in each run.
    - The retained reader accepts the result across compartments. There
      is no controller factory error, no audio submission and no change to
      the stored Position before Play.
    - After delivery and startup, the manager is paused and
      `diagnostics.engine()` shows a live plugin controller. Count speech
      requests and audio source starts for the selected sentence separately.
      Expect zero of each before Play and exactly one of each after one
      explicit Play.
    - Restore the delayed function, speech double and preferences. Close
      and remove the fixture and its local records.

### 5.11

11. **Disable during startup** (#520). Use only an isolated installation
    with WebDAV off. Hold a plugin locale read locally, enable, disable
    while startup is pending and release the read. Repeat with a delayed
    Position database close and Disable, Enable, Disable before release.
    Check the order of the host callbacks in the log.
    - The final Disable leaves no plugin global, new reader override,
      Player or active toolbar listener. There is no late startup log.
    - A subsequent Enable starts once, with one reader override and one
      working toolbar. Disable removes both and closes the database once.
    - Restore the delayed functions and initial enable state and remove
      the test reader. The artificial database timeout stays a host test.

### 5.12

12. **Resume a retained session after an update** (#522). With two
    fixture readers in the isolated profile, start synthetic audio in
    one reader and reinstall in place. Use a controlled Voice, disable
    WebDAV and keep audio muted. Inspect `diagnostics.pluginPlayer()`
    and the actual frame in the reader.
    - After installation the same session is paused and its Player is
      hidden. The layout key leaves the layout unchanged.
    - Press trusted Shift+Space. Once playback resumes, the frame is
      visible, the toolbar button is expanded and Shift+P changes layout.
      Verify that the other reader stays closed. Repeat the installation
      and use the reader's native start command instead of Shift+Space.
      Each resume starts audio once, including after a further pause.
    - Stop both readers, remove fixtures and restore the layout,
      speech double and saved preferences.

### 5.13

13. **Account change during Voice discovery** (#523). Use only a
    disposable installation with WebDAV off. Substitute both the account
    state and the native Voice, Credits and speech methods before opening
    the fixtures. Use an in-memory local listing too. Block all real
    requests. Do not sign in, unlink an account or change stored credentials.
    - In a tab and a reader window, confirm the simulated signed-in flag.
      Hold the Premium listing for a saved Voice and press Play. Confirm
      `diagnostics.liveVoiceList()` shows the local source ready and
      Zotero loading.
    - Simulate sign-out through the account double and host notification.
      Confirm both reader flags change before the refreshed list. Release
      the old response. The open Player offers the local Provider only.
      No activation or speech submission occurs.
    - Repeat with a simulated return to signed-in before release. Only
      the current list appears. A new Play starts the saved Voice once.
    - Restore the doubles and flags. Remove fixtures and restore preferences.

### 5.14

14. **A delayed refusal across two reader windows** (#524). Use an
    isolated installation with WebDAV off. Install doubles for the
    account state, Voice lists, Credits and speech before opening either
    fixture. Block all external requests. Never use the real sign-in,
    sign-out or account controls.
    - Open Premium fixtures in a tab and a separate reader window. Pause
      one and hold the other's speech response. Simulate the account
      notification and verify that the reader flags change. Repeat with
      the simulated account restored before the old response arrives.
    - Return a Daily limit from the old request. Both Players must remain
      open. Check the visible tier switch, absence of a reminder and the
      unchanged last action in `diagnostics.zoteroRefusals()`.
    - Return the same refusal on a fresh request with no account change.
      Both Players close once. Premium switches off, one reminder appears
      and the diagnostic reports `daily-limit` with two closed readers.
    - Restore the doubles and fixture preferences, including the tier
      switches. Remove fixtures and their local records.

### 5.15

15. **Zotero 11 reader compatibility** (#534). Use the prepared, muted
    Zotero 11 instance with WebDAV off. Check baseline 0 and open only
    fixture A in a new tab. No reinstall or paid speech is needed.
    - Confirm the add-on is compatible and active. Check clean startup
      and `diagnostics.patches().interfaces` for a hijacked reader with
      both slots current. Call the delivered interface's synchronous
      Premium setter with true. Its getter must still return boolean
      false and the native Premium switch preference must stay unchanged.
    - Use the PDF's new document session via `_loadSDT()`. Expect
      nonempty content and a mapper. Check that a search jump through
      `_searchController._onNavigate` using a valid PDF position changes
      `diagnostics.sentenceInView()` from automatic to manual Follow
      with reason `find`. Check the destination reached native navigation.
    - Restore any touched settings and close and erase the fixture
      (3.26). Complete cleanup 7. The version bounds and the Zotero 10
      callback are covered by the local build and PDF Follow tests.

### 5.16 — Resume fails before the Player refreshes (#595)

Use [baseline 0](../baseline.md) and only the retained reader setup of
5.12. In an empty offline READY profile, use `fixture-b.pdf` and the
[loopback OpenAI Compatible double](voice-catalog.md#retry-across-readers).
Adapt the kit's `update-open.js`, `update-pair.js` and `update-hidden.js`
for one reader. Disable caching. Count speech POSTs for the target
sentence separately from Prefetch.

1. Start a long silent clip. Reinstall the assigned XPI in place while
   it plays. Verify both hashes, startup, WebDAV off, mute and the
   replacement sandbox's interception before input. Require the same
   active manager, paused without an error, and a hidden Player with a
   new resource URI. In `diagnostics.engine()` require `stats.adopted`
   above zero and `controller.ours` true.
2. With no selection, press trusted Shift+Space once. Immediately
   reject the target POST as a network failure. Record the order of
   keydown, error and frame reveal in one runner step. Observe the
   manager state callback and actual frame visibility. Require
   `paused: true` with `error: "network"` while the frame is still
   hidden. A Player already open before failure cannot test this race.
3. Without further input, expect `diagnostics.pluginPlayer()` to show
   `open: true`, `state.playing: false` and `state.retry: "playback"`.
   Check a visible, nonzero `#ztts-player-frame` and toolbar
   `aria-expanded="true"`. Open the status button. The playback error
   and `.retry[data-operation="playback"]` must be visible. Leave Retry
   untouched. Expect one target POST after reinstall and no new audio
   start. Record the injected error separately during cleanup.

Use `update-close.js` and `update-audit.js` for teardown and preference
checks, [3.26](playback.md) and [cleanup 7](../cleanup.md). Restore any
hooks before leaving the fixture. `test/ui/player.test.ts` controls the
250 ms interval and covers preexisting errors and unrelated listing
failures. Only the installed reader can show the actual replacement
frame and trusted key path.
