# Scripts: Reading positions

[Case](../../cases/reading-positions.md) · [Checklist index](../../README.md) · [Tester workflow](../../../../.agents/zotero-tester.md)

## Scripts

| Script | What it checks | What it expects | Params read | Last run |
| --- | --- | --- | --- | --- |
| `00-baseline-and-seed-upgrade.js` | Baseline 0 and #22 setup: isolates WebDAV, snapshots named prefs and all position tables, imports one fixture, writes conflicting retired-pref and SQLite positions | WebDAV folder false and transports settled; fixture row added exactly once; no secrets or row values in output | `fixtureTitle` | `…reading-position-upgrade` |
| *(bridge)* | `zotero_plugin_install` with the brief's immutable XPI, followed by `zotero_plugin_list` and immediate `diagnostics.startup()` | `1.18.0-beta`; SHA-256 `99c53992582ae6b21e221119635cfbd202edaa175238b8a5ba2e15b9fd7788a8`; all startup steps `ok`, `failed: []`, no split step | XPI path | 2026-11-22 |
| `01-verify-upgrade-preservation.js` | #22: the same SQLite row and legacy pref survive; store startup and WebDAV diagnostics | Exact row bytes and timestamp; baseline tables plus one fixture row; store `open`; no legacy import diagnostic | state from `00` | `…reading-position-verify` |
| `90-remove-fixture-and-restore-rows.js` | Erases only the imported fixture, restores all four SQLite tables and the retired pref snapshot | Fixture absent; every table matches its baseline snapshot; WebDAV stays off for the in-memory store refresh | state from `00` | `…reading-position-cleanup` |
| *(bridge)* | Reinstall the identical XPI to reload the restored position tables, then list and immediately run startup diagnostics | Same XPI hash/version; all startup steps `ok`; baseline tombstones loaded | XPI path | 2026-11-22 |
| `99-final-restore.js` | Restores WebDAV, volume and debug-store state; audits prefs, rows, tabs and window | Original values and user-value flags; rows/tombstones at baseline; fixture absent; window minimized | state from `00` and `openai-split/00` | `…position-final-audit` |
| [Positions setup](../_shared/README.md) | 5.3.1, run `positions-gate.js`, `positions-baseline.js`, `positions-silence.js`, `positions-open.js`, `positions-controls.js` from `_shared` | Verified build, empty READY, folder off, muted, only the synthetic Compatible voice, idle PDF | `issue: 431`, `inputs`, `stubPort` | 2026-12-27 |
| `431-capture.js` | Start, probe the clock and pause on the page-two sentence at 0.5× | Unique rounded center miss, ±4 intersects the same Segment, stored point hits a glyph inside it | Runner state | 2026-12-27 |
| `431-store.js` | After closing, check the drained row. On the second close seed only this key's pos | Exact captured bytes first, then only pos changes to the missed center | `seed` false then true | 2026-12-27 |
| `431-resume.js` | After each reopen press trusted Shift+Space once and forward original lookup arguments | Lookup, first active Segment and running Engine all at N with the same text | `point` as `captured` then `legacy` | 2026-12-27 |
| [Positions cleanup](../_shared/README.md) | Teardown, stop stub, reinstall, gate and audit | Four tables and prefs exact, no residual hooks, tabs or fixtures | Runner state | 2026-12-27 |

## Before you start

- For 5.3.1 skip #22. From the root run
  `python3 test/fixtures/reader-regressions/prepare.py`. Use the printed
  [inputs](../../../fixtures/reader-regressions/README.md) directory
  for `inputs` (`resume-gap.pdf`). Keep one [runner](../_shared/README.md)
  state with `issue: 431`. Use kit `_shared` for all `positions-*.js`
  and `reading-positions` for `431-*.js`. Start
  `node test/zotero-dev/scripts/prefetch-cache/fake-openai.mjs` and pass
  its numeric loopback port as `stubPort` to `positions-silence.js`.
- After capture run `positions-close.js` with `reinstall: false`, store
  without seeding, run `positions-open.js` and resume the captured point.
  Close with `reinstall: true`, seed, reinstall the identical XPI and
  list. Run gate immediately, rebind silence, reopen and resume legacy.
- Run `positions-teardown.js`, stop the stub, reinstall and list, then
  run `positions-gate.js` and `positions-audit.js`. Read errors and reset.

- Use the READY disposable session and call every bridge tool through `node scripts/test-zotero.mjs call <session> <tool> [args.json]`.
- This kit's baseline script runs before `openai-split/00-seed-upgrade-legacy-prefs.js`; retain `Zotero.ZoteroTTSRun.state` between runs.
- Fixture: `fixture-a.pdf`, imported as a standalone attachment. No reader, provider, playback or native dialog is opened.
- Cleanup restores the original four-table snapshot and removes any test tombstone. The same-XPI reinstall clears in-memory store state before the final audit.

## Limits

- #431 first showed playing with AudioContext suspended. The extra
  captured-point pass confirmed clock movement on Segment 5.
- Settings-file restore and shared-settings merge are unit-only checks.

## Runs

| Date | Build | Report | Items | Notes |
| --- | --- | --- | --- | --- |
| 2026-11-22 | 1.18.0-beta; Zotero 10.0.9 | main-session report | 5.1 UPGRADE PASS | Previous 1.17.3-beta3 XPI `2094089c…`; candidate `99c53992…`; 1 SQLite row and the conflicting legacy pref survived exactly. Cleanup restored all four tables and removed the fixture/tombstone. 14 plugin lifecycle lines, zero dead-object lines; Zotero's error list had 4 expected install exceptions, 14 locale-resource notices and 2 React DOM attribute-sanitization warnings during erase. |
| 2026-12-27 | 1.17.10-beta9, Zotero 10.0.11 | [#431](https://github.com/xujialiu/Zotero-OpenReader/issues/431#issuecomment-8110444441) | 5.3.1 PASS | Segment 5 for both points, one lookup per press. The clock advanced on 5 after a transient suspended state. |

### Two-reader check in a disposable profile

| Script | Check and expected result | Parameters |
| --- | --- | --- |
| `position.js` | In the December 19 run, after engine/finish.js, Skip while paused to 14. Closing saved page 1 at (324.5, 708.9). | None |

Use the [shared setup and cleanup](../prefetch-cache/README.md#two-reader-check-in-a-disposable-profile)
when checking the installed reader's close hook. The local Position
capture and import tests are listed in the [case](../../cases/reading-positions.md).

[2026-12-19, 1.17.9-beta2, Zotero 10.0.11, focused PASS and limits](https://github.com/xujialiu/Zotero-OpenReader/issues/313#issuecomment-7862968758).
