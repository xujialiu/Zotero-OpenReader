| Script in order | Check | Expected measurements | Params |
| --- | --- | --- | --- |
| base.js | Snapshot named prefs, debug, errors, host and Position | 0 rows, no readers/settings, folder off and idle, volume 0, System only, PDF switches off | — |
| open.js | Settings help, import, begin reader open | Unchecked beta switch, warns about captions and notes | pdf (absolute generated file) |
| off.js | Select Samantha and pause, save original Positions | 12 segments, first table 238/236/221 characters, pdfTables null | — |
| guard.js | In-pane Cancel then Close and continue | Active paused/off then inactive/on | — |
| on.js | Disable cache, play first caption, compare rectangles and Engine timings | 3 skipped, 7 retained, clock advances to page 2, 6 requests including 5 prefetched | — |
| nav.js | Start, Jump, paused and playing skips, end | 2, 3, four round trips 3→2→3, ended without a clip | — |
| notes.js | Enable footnote skipping after close | 7 published, 3 tables, 2 pages checked, 1 omitted, Jump to index 6 | — |
| restore.js | Close, erase, restore named prefs with memory last, debug and geometry audit | 14 true, no rows/item/windows except minimized library, review errors and log | — |

## Before you start

- Use the prepared disposable bridge. Ping, list plugins and verify
  hashes and startup. Confirm the seeded English System voice Samantha
  in memory and the System catalog, no paid providers, volume zero,
  sync off, no readers, no settings and a minimized library.
- Generate the PDF with `test/fixtures/pdf-tables/make_fixture.py` in
  scratch. Use the [shared runner](../_shared/README.md) from the
  checkout with `root` set to external scratch and `dir` set to this
  absolute kit directory. Run one row at a time, keeping the same state.
  Inspect full results in `.tmp/zotero-dev/one/results` under scratch.
- Review each result before continuing. After opening, check
  `state.tables.manager()` for readiness within 24 seconds. Confirm
  the settings document supports `dialog.showModal` before the guard.
  Restore the fixture window to check geometry. Stop on failure. After
  import always run the restore step, check `zotero_read_errors`, reset
  the runner and remove the generated PDF.

## Limits

- A fresh Player can leave the manager idle or `selectedVoiceID` null.
  The successful off check ran on an activated, paused fixture after
  earlier voice polling timeouts. Check the resolved voice and Engine
  ID. The sequence has yet to run from a second fresh launch.
- One voice activation logged blocked audio. Explicit Play with reader
  activation restored the audio clock. The read-only `Subprocess.call`
  prevented capture of raw speech arguments. Match Engine request and
  clip counts to per-Segment timings and Prefetch order. A host test
  checks requests across a Handoff.

## Runs

All eight scripts last ran on 2026-12-17 with 1.17.8-beta3 at `2bf30fb`
on Zotero 10.0.11. Items 1, 2, 4, 5 and cleanup passed. Item 3 passed
for the reading list, audio progression, geometry and Engine requests.
Direct subprocess capture was not testable.
[Verification table for #307](https://github.com/xujialiu/Zotero-OpenReader/issues/307#issuecomment-7798278301)
