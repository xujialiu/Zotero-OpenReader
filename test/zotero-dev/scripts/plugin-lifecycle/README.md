# Scripts: Install, in-place reinstall and reload

[Case](../../cases/plugin-lifecycle.md) · [Checklist index](../../README.md) · [All scripts](../README.md)

| Script | What it checks | What it expects | Params it reads |
|---|---|---|---|
| `00-baseline.js` | Startup identity, volume/memory pref snapshot + mute, debug store on, owner readers left alone, position rows/legacyPref | beta7 `startup()` all `ok`; volume becomes 0; memory already a listed (`::`) voice; rows/legacyPref recorded for the return check | none |
| `01-window-and-tab.js` | Opens fixture A in a reader WINDOW, waits for `_internalReader`, closes it with `reader._window.close()`, confirms the dead entry; opens fixture B as a tab after it, selects it, waits for its pages | entry stays listed at the same index; `_window.closed`, `isDeadWrapper(_internalReader)` and `isDeadWrapper(_iframeWindow)` all true; tab reader listed after it, selected, pages rendered | `root`, `fixturesDir`, `runId` |
| `02-post-reinstall-checks.js` | Run after the tester's own second, in-place reinstall: `startup()`, the debug log's stop/start pair, the six per-reader diagnostics, `liveVoiceList`, `highlight` patched | `startup()` all `ok`; bare `[zotero-tts] started`; 0 `can't access dead object` lines from `stopped` on; all six diagnostics: dead row exactly `{gone:true}`, tab row a real object; `liveVoiceList` non-null for the tab; `highlight` shows the tab's PDF view `patched:true` | none |
| `03-third-fixture-attach.js` | A third fixture tab opened after the reinstall (attached only through `renderToolbar`): `pluginPlayer()` row, ids before any open, toolbar button opens the Player, then a trusted Shift+Space | ids exist before any open; `pluginPlayer().readers` grows by one, the new row `failed:null`; toolbar click flips `playerOpen` true with `.read-aloud-popup` `none`/`ABSENT`; Shift+Space (`consumed:1`) flips `playerOpen` true within the ceiling, popup `none`/`ABSENT` throughout (see Limits on `active` timing); reading stopped and Player closed after | `root`, `fixturesDir`, `runId` |
| `03b-shift-space-extended-check.js` | A longer, isolated re-check of Shift+Space alone on the same idle reader, for a clean read when 03's own ceiling is borderline | `playerOpenAt` in the low hundreds of ms on an idle reader; records whether `activeAt` ever fires within 30s; closes the Player again after | none (reads `state.fixtures.c`) |
| `04-cleanup.js` | Splices the dead entry (`_window.closed` true), closes the tab readers, erases all three fixtures, restores volume/memory (memory last), reports position rows and final `startup()` | dead entry gone, 3 readers → the owner's 1; fixtures erased; volume/memory byte-identical to the baseline snapshot; position rows back to the baseline count; `startup()` still all `ok` | none |
| `05-218-baseline-snapshot.js` | Saves named prefs, the exact native voice pref and fixture B Document voice value/user-bits, window/readers and debug-store state; masks headers and memory in output | First baseline retained; B's effective saved Document voice, `defaultVoice`, legacy memory, and header/native user-bits recorded privately | none |
| `06-218-prepare-readers.js` | Reuses prepared A/B items; closes the original A tab, leaves A's window reader dead/listed, then opens and selects B as a tab | dead A at index 0; live B at index 1 with PDF pages rendered | `state.fixtureA`, `state.fixtureB` |
| `07-218-initial-diagnostics.js` | Four diagnostics and gone-index no-op; confirms B's pre-existing manual Document voice before activation | gone then live at index 1; B saved `fishspeech::cedar`/manual; `readAloud.memory` is not used as B's choice | `state.deadReader`, `state.liveReader`, `state.beta3Baseline` |
| `08-218-shift-space-activation.js` | One trusted Shift+Space on B while A is gone; snapshots manager activation and new `takeOver` errors | Player and manager activation times recorded; B selects its saved local Document voice; zero new plugin `takeOver` errors | `state.deadReader`, `state.liveReader`, `state.beta3Baseline` |
| `09-218-local-voice-switch.js` | On the idle live manager, selects Fish Speech `bella`, then returns to `cedar` | both local IDs are selected; final manager/document choice is `fishspeech::cedar` | `state.liveReader` |
| `10-218-global-speed.js` | Changes Global speed 1.0→1.1 on the live manager, then restores the captured value/user-bit | manager speed 1.0→1.1→1.0; pref 100→110→100, original user flag restored | `state.liveReader`, `state.beta3Baseline.prefs.speed` |
| `11-218-final-diagnostics.js` | Repeats four diagnostics after the voice change and targets the gone index | gone row plus live index 1; live `selected` is non-null `fishspeech::cedar` before and after the no-op | `state.deadReader`, `state.liveReader` |
| `11-218-final-diagnostics.js` | Repeats the four diagnostics after beta3-over-beta3 reinstall and startup | same gone/live order; unchanged non-null Cedar on the live row | `state.deadReader`, `state.liveReader` |
| `13-218-cleanup-restore.js` | Splices A's dead entry, closes B, restores every captured named pref, Document voice/native values and user-bits, reselects baseline A and minimizes | baseline A/B items remain; exact prefs and Document voice restored; WebDAV false; one selected A reader; host minimized | `state.fixtureA/B`, `state.beta3Baseline` |
| `_shared/positions-gate.js` | Prepared build and each cleanup reinstall | Both digests match READY, 33/33, v6, quiet, muted | none |
| `account-base.js` | Empty disposable profile, snapshots, HTTP and fetch guards | Folder explicitly off, four empty tables, volume 0 | issue 523 or 524 |
| `account-pair.js` | In-memory account, catalogs, Credits and speech before PDF import | Tab and separate window both signed in through the double | fixturesDir |
| `account-list.js` | 5.13, hold Premium across notifications | Local ready, Zotero loading, no stale start, first sentence once on fresh Play | back false then true |
| `account-pane.js` | 5.14, clock, pause tab and watch both frames and Settings | Advancing clock, Premium shows Disable | none |
| `account-refusal.js` | 5.14, hold window speech and deliver Daily limit | Stale leaves both open, fresh closes each once with one reminder | mode out, back, fresh |
| `account-clean.js` | 3.26, remove fixtures and hooks, compare tables | Selection, attachments and readers 0, database exact | none |
| `account-post.js` | After same-XPI cleanup reinstall and shared gate | Fetch guard verified again, volume 0 and folder off | none |
| `_shared/positions-audit.js` | 7, restore named preferences with memory last | Exact values and flags, no HTTP, minimized. Classify injected errors | none |
| `update-base.js` | Empty offline session and guards before upgrade | Five zero counts, explicit off and mute | issue 519 or 522, 518 for setup only |
| `update-check.js` | After list and shared gate | stop, bound, start in order, idle, no requests | none |
| `update-audit.js` | Remove guards and compare named prefs and counts | No differences, minimized | none |
| `update-db.js` | Before opening fixtures and after cleanup reinstall | Four empty tables and zero memory counts | none |
| `update-open.js` | Synthetic PDF and silent speech, real source tap | Saved voice, guard and Xray tap verified | role A or B, fixturesDir |
| `update-hold.js` | Select last sentence and hold first segment result | Pending, active, target, no controller or POST | none |
| `update-delivery.js` | After reinstall, release B or inspect gap delivery A | Same manager paused, index 2, positions unchanged, zero starts | none |
| `update-play.js` | Explicit Play, clock and source check | One POST, one start at 17 s for A or 19 s for B | none |
| `update-pair.js` | Start A with B closed and monitor both frames | One 120 s start, clock advances at index 0 | none |
| `update-hidden.js` | After install, trusted Shift+P | A paused, both hidden, no layout change or start | none |
| `update-resume.js` | Resume, Shift+P, pause and resume | A visible and expanded, B closed, one layout step, starts 2, 2, 3 | native false then true |
| `update-close.js` | Restore hooks, remove fixtures and keyed records | Four zero counts, minimized | finish true |

Before you start:

- For 5.10 run each role separately with issue 519. Use session ping,
  list, shared gate, update-base, update-db and update-open. Supply the
  synthetic prefetch-A.pdf and prefetch-B.pdf in fixturesDir. Proceed only
  in the assigned empty disposable profile with external traffic blocked.
- Run hold and reinstall within 90 seconds. Check list before and after
  each same-package install, then the shared gate and update-check.
  Confirm the two digests, all 33 steps, stop, new binding, start and
  explicit WebDAV off and mute. Run delivery then play. Inspect traces
  for delivery before binding on A or after startup on B.
- For 5.12 use issue 522 with the same independent baselines. Open A
  then B in each run. Run pair, reinstall, check both gates, run hidden
  and resume. Use native false in the first run and true in the second.
  Allow the host to focus the selected reader. Check actual
  frame dimensions, toolbar state and key trust in the results.
- Always run close, reinstall with the same checks, then update-db,
  error review and update-audit before reset. Before cleanup, verify
  the assigned disposable database was empty at baseline. Stop unless
  the library ID, fixture key and document ID match the same fixture.
  The plugin database connection closes
  after each use. In-memory deletion counts clear on reinstall.


- For 5.13 and 5.14 use only the account rows above, starting each
  with session-bound ping, plugin list and the shared gate. Use the
  empty, offline READY profile with WebDAV explicitly off and the
  synthetic prefetch-A.pdf and prefetch-B.pdf in fixturesDir.
- Keep runner state between steps. Use issue 523 with list twice,
  then a separate baseline for 524 with pane and refusal three times.
  Opening via the toolbar starts Play. While waiting, Play is disabled.
  The double answers Settings model menus and Local entirely in memory.
- Always run account-clean, check exact tables, reinstall the pinned XPI
  in place to clear memory tombstones, check list and gate, then post
  and audit. Check errors and reset before the next baseline.

Historical 5.9 setup:

- Build and bridge: `zotero_ping`; `zotero_plugin_list` for the installed
  version; install the xpi; `zotero_plugin_list` again; grep the installed
  bundle for `readerGone` as the build proof (beta6 has none), never the
  version string alone; `diagnostics.startup()` all `ok` before any reader
  is opened.
- WebDAV isolation (workflow "Test WebDAV first") runs once per zotero-dev
  session, outside this kit, before installing. This case's own scripts
  never read or write `webdav.url`/`username`/`password`.
- Fixtures: `fixture-a.pdf` (the window fixture, deliberately left dead),
  `fixture-b.pdf` (a tab opened before the reinstall), `fixture-c.pdf` (a
  tab opened after it, for the `renderToolbar` attach check). `01` imports
  A and B; `03` imports C.
- The item 5.9 reinstall itself — a second, separate `zotero_plugin_install`
  of the same xpi — is made directly by the tester between `01` and `02`;
  it is not a kit script, the way an external reinstall/reload is handled
  in every other lifecycle-adjacent kit.
- Cleanup order: `04` splices the dead entry, then closes and erases the
  fixtures and restores volume/memory (memory last); only then does the
  tester restore the WebDAV url and sync switches outside the kit.
- The 2026-11-22 #218 addition uses the already imported handoff fixtures
  in `state.fixtureA/B`; it does not import or erase them. Run `11` before
  the same-XPI reinstall and again afterward, then run `13` for cleanup.
- `05` captures exact values and user-bits for the single B Document voice
  pref, `readAloud.defaultVoice`, legacy memory, Fish Speech headers and
  Zotero's native voice pref. It never prints those raw values; cleanup
  restores them from this first snapshot.
- The beta3 retrial begins with the already-open fixture A tab from READY;
  after the beta3 install/reinstall, run `zotero_plugin_list` and synchronous
  `startup()` before further reader diagnostics. The fixed-over-fixed
  reinstall is tested with dead A and live B listed.
- Before `08`, `07` requires the already saved manual B choice
  `fishspeech::cedar`. It is the effective Document voice; the legacy
  `readAloud.memory` value is not used to seed the read.

Limits:

- The first #519 tap missed playback, so exact starts were unverified.
  Cleanup left a deletion marker and blocked #522. The retry used
  keyed cleanup and an unwaived iframe tap with a positive control.
- For #522, observe keys on the host before reinstall. The iframe
  missed a consumed Shift+Space. Close both tabs before clearing
  selection to avoid a native preview error.
- #524 setup blocked three Settings menus until the double returned
  empty lists. No real account or audible output was tested.
- The #524 audit flags two injected network errors and one
  daily-limit-exceeded. Verify these against the baseline ring and
  check all other audit fields independently.
- Use the nested primary view for PDF geometry. The outer iframe owns
  the toolbar and audio context. Identify Player rows by insertion order
  and cross-check each frame because the diagnostic omits item IDs.
- Historical #143 measured a cold Shift+Space open at 11.9 seconds and
  a warm open at 216 ms. Neither established activation. One fast close
  hit a native missing jump button. Dead windows can cause native
  session-save errors. Check plugin stacks separately.
- For #218, beta3 consumed the shortcut and activated Cedar at 100 ms
  without new takeOver errors. Speed and voice round trips passed.
  Native reload noise included undefined and locale messages. The
  reason-7 stop preceded startup with 31 steps and the folder off.

Runs:

| Run | Coverage | Result |
|---|---|---|
| 2026-09-25 / 1.14.4-beta7 ([issue #143](https://github.com/xujialiu/Zotero-OpenReader/issues/143), item 5.9; xpi SHA-256 `53894aa6028828df62f7b555ada96044f07480b86b2513aa49c7f84cab856bd0`) | Build proof (beta6→beta7, `readerGone` 0→4); dead window entry created and confirmed (`_window`/`_internalReader`/`_iframeWindow` all dead); live tab listed after it; in-place reinstall over the dead entry; `startup()`, debug log, all six per-reader diagnostics, `liveVoiceList`, `highlight` patched; a third post-reinstall fixture attached via `renderToolbar`; toolbar button and Shift+Space both open the Player with Zotero's own popup never shown; cleanup (splice, close, erase, restore) | PASS on every expectation in the brief; see Limits above for incidental, unattributed findings (session-autosave dead-object throws, a native jump-button throw, and the Shift+Space `active` timing) surfaced along the way |
| 2026-11-22 / 1.17.3-beta3 ([issue #218 verification](https://github.com/xujialiu/Zotero-OpenReader/issues/218#issuecomment-7069152402), item 5.9; xpi SHA-256 `25787d3dd5843e94ed5c9f734b7a890be46f3ccb6653dcd9e7a7ddab6eb1b657`, bundle SHA-256 `6363a0ef2fa0b93d6885febdf875dd1696724fa4cf05ddd738ccc8ea6265fcf3`) | Four diagnostics/order, B Document voice precondition, one Shift+Space on B while A is gone, zero new plugin takeOver errors, local voice round-trip, speed, beta3-over-beta3 reinstall/startup, cleanup | PASS on all requested checks. Manager active at 100ms; live Cedar no-op and speed/voice restore passed. Zotero-native autosave errors while A was listed remain in Limits. |
| 2026-12-27 / 1.17.10-beta11 ([#523](https://github.com/xujialiu/Zotero-OpenReader/issues/523#issuecomment-8111757065), [#524](https://github.com/xujialiu/Zotero-OpenReader/issues/524#issuecomment-8111757799)) | Account and shared rows above, real tab and window with in-memory doubles | PASS 5.13 and 5.14, including fresh Play and fresh refusal |
| 2026-12-27 / 1.18.0-beta ([#519](https://github.com/xujialiu/Zotero-OpenReader/issues/519#issuecomment-8114023023), [#522](https://github.com/xujialiu/Zotero-OpenReader/issues/522#issuecomment-8114023612)) | beta11 upgrade, 5.10 gap and post-startup delivery, 5.12 keyboard and native resume | PASS on retry, including source counts and keyed cleanup |
