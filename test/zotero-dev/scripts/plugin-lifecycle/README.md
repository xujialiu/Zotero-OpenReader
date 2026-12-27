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

Before you start:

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

- #524 setup blocked three Settings menus until the double returned
  empty lists. No real account or audible output was tested.
- The #524 audit flags two injected network errors and one
  daily-limit-exceeded. Verify these against the baseline ring and
  check all other audit fields independently.
- **The PDF viewer is a NESTED iframe**, not the document `01` first
  checked — found live 2026-09-25: `reader._iframeWindow.document` is the
  reader-ui chrome (toolbar/sidebar); the pdf.js content is at
  `reader._internalReader._primaryView._iframeWindow.document`. `01`'s
  first pass measured `pagesRendered:false` off the wrong document; a
  direct follow-up check on the correct one found 2 rendered canvases
  (2360×3054 and 300×150, `readyState:"complete"`) at that same moment.
  The persisted script now reads the correct document; this run's
  `pagesRendered:true` evidence for fixture B is that live follow-up, not
  the superseded sample inside `01`'s own JSON result.
- **`pluginPlayer()` rows carry no itemID** (`ui/player.ts`'s own
  `inspect()`): a newly attached reader is identified by the reader count
  growing by exactly one and being the last row (the internal `entries`
  Map's insertion order), cross-checked against a direct DOM query of that
  reader's own document for `#ztts-player-toggle`/`#ztts-player-style`/
  `#ztts-player-frame`.
- On a first list load Shift+Space took 11.9 seconds to open the
  Player. The idle recheck took 216 ms. Neither proved activation.
  A fast close also hit a native missing jump button.
- A deliberately dead window can cause native session autosave errors.
  Distinguish those stacks from plugin failures around reinstall.
- **Beta3 Shift+Space activation passed on B while A was gone.** The
  pre-press `documentVoices()` row saved manual `fishspeech::cedar`; the
  single key was consumed, Player opened at 100ms, and the manager became
  active at 100ms on Cedar. It was paused and closed in the same script.
  The debug-store `takeOver` error count stayed at 2 (the beta2 baseline):
  zero new plugin `takeOver` errors. The voice round-trip then selected
  `bella` and restored `cedar`; speed changed 1.0→1.1→1.0.
- Zotero's own session autosave logged three dead-object errors while the
  deliberately dead A entry remained listed (`reader.js:0:92`/`:126`,
  `getSecondViewState → getWindowStates → Zotero.Session.save/debounceSave`).
  They were native, not plugin stacks. No new plugin dead-object line
  appeared after the pre-install snapshot or after the beta3 stop marker.
- A one-off `manager.loadVoices(true)` probe at 04:01 produced four
  `uncaught exception: undefined` entries and locale fallback messages
  with empty source fields; it was not retained as a case script. The
  beta3-over-beta3 install at 04:24 also produced four unscoped
  `uncaught exception: undefined` entries and missing `branding/brand.ftl`
  messages; the console entries had empty source fields and no plugin
  stack. Reopening fixture A later produced `InstallTrigger is deprecated`
  and the same locale fallback.
- The beta3 reinstall logged `stopped (reason 7)` before `started`;
  `startup()` passed 31 steps and `positionSync()` stayed `folder:false`.
  The debug store grew from 1476 to 1594 lines, with `stopped` at 1493 and
  `started` at 1567; the plugin `takeOver` error count remained at the two
  beta2 baseline entries.

Runs:

| Run | Coverage | Result |
|---|---|---|
| 2026-09-25 / 1.14.4-beta7 ([issue #143](https://github.com/xujialiu/Zotero-OpenReader/issues/143), item 5.9; xpi SHA-256 `53894aa6028828df62f7b555ada96044f07480b86b2513aa49c7f84cab856bd0`) | Build proof (beta6→beta7, `readerGone` 0→4); dead window entry created and confirmed (`_window`/`_internalReader`/`_iframeWindow` all dead); live tab listed after it; in-place reinstall over the dead entry; `startup()`, debug log, all six per-reader diagnostics, `liveVoiceList`, `highlight` patched; a third post-reinstall fixture attached via `renderToolbar`; toolbar button and Shift+Space both open the Player with Zotero's own popup never shown; cleanup (splice, close, erase, restore) | PASS on every expectation in the brief; see Limits above for incidental, unattributed findings (session-autosave dead-object throws, a native jump-button throw, and the Shift+Space `active` timing) surfaced along the way |
| 2026-11-22 / 1.17.3-beta3 ([issue #218 verification](https://github.com/xujialiu/Zotero-OpenReader/issues/218#issuecomment-7069152402), item 5.9; xpi SHA-256 `25787d3dd5843e94ed5c9f734b7a890be46f3ccb6653dcd9e7a7ddab6eb1b657`, bundle SHA-256 `6363a0ef2fa0b93d6885febdf875dd1696724fa4cf05ddd738ccc8ea6265fcf3`) | Four diagnostics/order, B Document voice precondition, one Shift+Space on B while A is gone, zero new plugin takeOver errors, local voice round-trip, speed, beta3-over-beta3 reinstall/startup, cleanup | PASS on all requested checks. Manager active at 100ms; live Cedar no-op and speed/voice restore passed. Zotero-native autosave errors while A was listed remain in Limits. |
| 2026-12-27 / 1.17.10-beta11 ([#523](https://github.com/xujialiu/Zotero-OpenReader/issues/523#issuecomment-8111757065), [#524](https://github.com/xujialiu/Zotero-OpenReader/issues/524#issuecomment-8111757799)) | Account and shared rows above, real tab and window with in-memory doubles | PASS 5.13 and 5.14, including fresh Play and fresh refusal |
