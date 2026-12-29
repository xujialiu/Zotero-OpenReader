# Plugin player

[Checklist index](../README.md) ·
[Script kit](../scripts/plugin-player/README.md)

Run the baseline first. Use disposable PDF and EPUB fixtures, a configured
provider, and muted output. Do not start or resume the owner's document.
Retain exact preference values and user-value flags; restore memory last.

For floating menu placement, Options, skip buttons, speed steps and the
top-bar default, also run [the player-controls case](player-controls.md).

## 1. Entry and layouts

- Install the xpi; all startup steps succeed. `diagnostics.pluginPlayer()`
  reports layout/readers from the sandbox. Count one frame, style,
  and toolbar icon per reader, with no prototype remnants.
- The plugin icon replaces the native icon in every reader.
  The player starts closed. Clicking on a
  fixture opens the player and activates the real manager; click again
  stops the manager and closes the panel.
- Bottom bar, Top bar and Floating panel switch from the player and from
  Settings. The manager/controller, selected voice, speed, volume, pause
  state and active segment survive a layout-only change. Bars lie 34 px
  over the document's edge, outside the sidebar, and the document area
  keeps its size ([player-cover](player-cover.md)). Menus stay 8 px
  above/below docked bars as the host frame expands; theme colors match
  native controls.
- Persist the layout, reopen Settings, and reinstall. The layout
  remains.

## 2. Real playback and selection

- Compare providers, languages, selected ids and regional voice rows to
  the patched manager and voice browser. No sample catalog remains.
- Pick two available voices and, where configured, two providers. Observe
  actual manager selection and shared memory, then real synthesis for a
  bounded fixture passage. No unexpected fallback to a metered tier.
- Pause/resume, change speed and volume, and close from the icon. Compare
  manager active/paused/speed, the shared volume pref and the actual gain.
  Muting remains in effect except for an explicitly identified check.
- Change voice/speed in Settings or by a shortcut; the player updates.
  Keyboard shortcuts work while a player control is focused; search and
  popup navigation do not trigger reading shortcuts.

## 3. Favorites and following

- Toggle a heart in the player; the shared favorite pref and an open voice
  browser update. Change it in Settings; the player updates. Restore the
  list. With favorites-only active, removing a voice used by any reading
  session is refused visibly; changes to unrelated favorites succeed
  without interrupting playback ([reading guard](reading-guard.md), #121).
- Follow the [A/M state case](player-following.md) for PDF/EPUB status,
  document-local mode selection, manual navigation and explicit recovery.

## 4. Errors and cleanup

- Invalid/stale choices and playback errors are visible, and Retry reaches
  the controller. A provider with no voices shows a useful empty/loading
  state. Do not make unbounded failing network requests for this check.
- Close fixtures, restore all touched preferences and flags, and inspect
  new errors by timestamp. The player must leave no duplicate nodes or
  callbacks that log dead-object errors after closing a tab or reinstalling.
- Report actual audio progression separately from muted transport/state
  evidence. Natural listening quality and perceived animation smoothness
  remain human checks when the environment cannot demonstrate them.

## 5. The only player (issue #134, ADR 0007)

1. **No switch.** Settings → OpenReader → Player has no *Use plugin
   player* row. `diagnostics.pluginPlayer()` has no `enabled`; each
   reader reports `open` and `failed` (`null`). A profile holding
   `zotero-tts.readAloud.usePluginPlayer` `false` (written before the
   install, restored after) gets the plugin icon and the Player on every
   open, and the pref is left as it was.
2. **Every way in opens the Player; Zotero's own never shows.** On a PDF
   and an EPUB fixture, in a tab and in a reader window (*Move to New
   Window*): the plugin's toolbar button, Cmd/Ctrl+Shift+R, Shift+Space
   and *Read Aloud from Here* each open the Player (`open: true`), and
   `.read-aloud-popup` and `#read-aloud` read computed `display: none` on
   every sample, taken every 50 ms from before the open until the reading
   plays. Close a reader window with `reader.close()`, never
   `reader._window.close()`: that skips Zotero's close and leaves a dead
   entry in `Zotero.Reader._readers`, which Zotero's own `Reader.open()`
   trips on for that item until a restart. Six startup steps failed on
   it at the next reinstall (2026-09-24); since 1.14.4-beta7 every
   startup walk skips it (issue #143, [plugin-lifecycle](plugin-lifecycle.md) 5.9).
3. **A failed Player blocks speech before the next refresh (#541).**
   Run [baseline 0](../baseline.md) on each disposable Zotero 10 and 11
   installation. Use the [Retry setup](voice-catalog.md#retry-across-readers)
   with only OpenAI Compatible and `fixture-b.pdf`. Adapt steps 12 and 13
   for input and frame failure. Step 13 alone leaves the resource broken
   and checks only eventual closure.

   - Parse the awaited `diagnostics.pluginPlayer()` result. Save its
     `resource` host's mapping with `nsISubstitutingProtocolHandler`'s
     `getSubstitution` and record the resolved URI. Remove only
     this instance's mapping with `setSubstitution(host, null)` before
     opening a fresh fixture tab. Wait for the document and manager,
     `failed: "frame"`, `ready: false` and the log entry
     `player did not finish loading`. Allow for background timer delays.
   - Start counting speech POSTs before input. Try the toolbar button,
     a trusted Shift+Space in the selected reader and the reader's
     `startReadAloudAtPosition` command for *Read Aloud from Here*.
     This checks the native entry point without opening a menu. Check
     each action separately. The reader or main window's
     `#ztts-speed-toast` must change from absent or transparent to
     visible with the localized `ztts-player-failed` message. Require
     no active manager, no open Player and **zero speech POSTs** from
     dispatch through the next refresh and settling.
     Check `_internalReader._state.readAloudState.popupOpen`
     is false and `.read-aloud-popup` absent or hidden. An undelivered
     key or a final closed state alone cannot establish refusal.
   - In `finally` restore the saved mapping with
     `setSubstitutionWithFlags` and `ALLOW_CONTENT_ACCESS` as at startup.
     Verify the original URI resolves again, even on failure. Close and
     reopen the fixture tab. Require `ready: true`, `failed: null` and
     no automatic speech. A fresh trusted Shift+Space must open the
     Player and send the fixture voice's first speech POST. Finish
     [3.26](playback.md) and [cleanup 7](../cleanup.md) even when
     running item 3 alone.

   `test/ui/player.test.ts` covers the synchronous refusal, attachment
   errors, resume, media Play, delayed activation and late frame recovery.
   For #619 the same suite throws during button creation, the initial
   snapshot and frame callback export. It checks refusal, reattachment
   and removal of the hiding rule on Disable. Keep those injected faults
   local. Item 3 exercises the shared refusal in Zotero through a frame
   timeout. It cannot establish that a callback export threw.
4. **An update mid-reading shows no Zotero player.** This beta must
   already be installed: an update *from* a build before #134 still shows
   Zotero's popup once, since that build's shutdown takes the hiding rule
   away. Start a fixture reading, muted and playing, then reinstall the
   same xpi in place. Sample `.read-aloud-popup`'s computed `display`
   every 50 ms from before the install until 2 s after the new
   `pluginPlayer()` answers: `none` on every sample. Afterwards:
   - the Player is closed (`open: false`);
   - the session is paused at the same segment (`diagnostics.engine()`
     `adopted`, as in the Engine case's item 24);
   - the plugin's button opens the Player and resumes from that segment.
5. **A disable hands Zotero's player back.** Tools → Plugins, disable
   OpenReader: no `#ztts-player-style`, `#ztts-player-toggle` or
   `#ztts-player-frame` in any open reader; Zotero's headphone button
   shows and opens Zotero's own player. Enable it again: the Player is
   back in every reader.
6. **An old backup skips the switch.** Human-only: the restore opens
   Zotero's file dialog, which blocks the bridge (see
   [limitations](../limitations.md), section 8); the unit test
   `test/core/settings-backup.test.ts` covers the skip. By hand, restore a
   backup file holding `"readAloud.usePluginPlayer": false` (the current
   backup with that key added): the restore message lists it among the
   skipped keys, and the Player still shows.
7. **The Options key falls through with the Player closed.** The key is
   the profile's *Player options* binding: Shift+O by default, Shift+Q on
   the owner's profile. After item 4, with the reading open and the Player
   closed, it changes nothing:
   `playerOptions()` reads `player: false`, `button: false`. In the
   Floating panel it folds and unfolds the rows.
8. **The wording.** The Zotero section's note says credits are bought on
   zotero.org, and the favorites switch reads *Offer only favorite voices
   in the player* (zh-CN *播放器中只提供收藏的语音*).

The executed scripts belong in `../scripts/plugin-player/`.

### Regression check (issues #337, #364)

Move the Floating panel to a lower corner. Expand and narrow the window. The
panel stays reachable. Leave status open during a failed listing and check
that the loading message is replaced.
