| Script in order | Check | Expected | params.args |
| --- | --- | --- | --- |
| _shared/positions-gate.js | Installed identity and isolation | Match READY hashes, all steps OK, idle, muted | — |
| plugin-player/541-base.js, plugin-lifecycle/update-db.js, _shared/offline.js | Snapshot and block both transports before import | Empty DB and library, loopback Compatible only, guard bound | issue 541 for shared harness |
| open.js | Select or import a disposable fixture and load SDT | Manager, installed mapper and patch ready | pdf |
| cold.js | Controlled request through view update, then late start | 96,000, index 0 then 95,968 | pdf 6000 16 |
| cold.js | Two PDF panes, notes on then off | 50,000, index 0 then 49,992, page 2499 in both, fresh list after change | pdf 12500 4 split |
| open.js, cold.js | EPUB and controlled starts | 401 original blocks, 50,000 synthetic Segments, index 0 then 49,992 | epub then epub 12500 4 |
| open.js, notes.js | Separate PDF with actual Engine binding and note checks | 50,000 Segments, positive checked count, no failures, local first sentence, mapping near block 0 | pdf-notes then pdf 12500 4 cold then pdf 12500 4 prepared |
| links.js | Two simultaneous loads on the notes reader and one repeat | Timer before resolution, both see restored chains 15–16–17 and 19–20–21, repeat preserves link identity and repair timestamp | — |
| open.js | Return to the original EPUB | Same reader ready | epub |
| play.js | Stop before publication | Pending with yields, one cancellation and no speech | stop |
| play.js | Start fresh at paragraph 2, Skip, estimate | Index 3 to 4, matching block and Highlight, moving clock, ready | real |
| open.js, play.js | Close separate pending tab | No publication or late speech, reader gone | epub-close then close |
| open.js, play.js | Native control | 17 Segments, native small-document, clock moves | pdf then native |
| open.js, play.js | Reopen prepared EPUB at paragraph 320 and pause after skips | cache, reuse increases, index 639 to 640, paused Position saved in state | epub then upgrade |
| Bridge list, install same XPI, list, _shared/positions-gate.js | Replace while paused | Same hashes and startup, folder off and muted | — |
| after.js, navigate.js | Reader after handback, then Skip | Same paused Segment and displayed source, no posts, next Position usable | — |
| _shared/stop.js, voices.js, plugin-player/541-close.js | Close, erase, clear fixture records | Only test voices, four empty DB tables, no readers | finish true |
| counts.js, authorized same-XPI cleanup reinstall, counts.js | Record database and memory separately | Empty tables before and after, memory deletions and shared documents both zero afterward | — |
| plugin-lifecycle/update-audit.js | Restore and compare, including flags and logs | No differences, errors or active hooks, geometry restored, minimized | — |
| exact.js twice | Restore machine ID after diagnostics and verify preference flags again | No differences on either return, second before list empty | — |

## Before you start

- Use only a fresh empty, signed-out disposable READY and its session-bound wrapper for every bridge call. Ping and list first. Follow the [shared runner](../_shared/README.md). Keep one state throughout. Pass each space-separated argument as a separate string in params.args. Check every returned result including inner errors.
- Import fixture-a.pdf and scroll-performance/scroll-performance.epub only. Keep the test Provider intercepted, System off, volume zero and WebDAV off. Stop and restore on any failure. Use the shared teardown even after an interrupted run. Reload for memory-only deletion counts only when authorized, and repeat the installation and isolation gates.
- The controlled receiver captures publication instead of starting speech. It uses the installed mapper, real reader registry, real view state and a five-millisecond interval through the last update. Require one publication, batched then cache, lazy, no fallback or pending work, two mappings at each start, matching word and paragraph spans and memoization. Split testing supplies screen coordinates for a page outside the fixture PDF and suppresses button display. Investigate gaps above 100 ms.
- Real audio checks restore the host for initialization and geometry. Times run from the reader's start command to intercepted POST and first observed positive Engine clock. No listening judgment. A paused replacement may have no current audio clip. Compare Position and active Segment.

### PDF note binding

Use a dedicated copy of fixture-a.pdf via open.js with pdf-notes. The notes.js step substitutes synthetic SDT and uses the installed mapper, native start at block zero and unmodified manager.setSegments. It forwards and counts mapper calls and records the highest mapped block through first playback. Check controller ownership, pdfFootnotes.checked, the first intercepted sentence, clock movement and restored state. Leave the disposable Document voice for voices.js. To include initial SDT loading in the heartbeat, omit prepared. Compare with prepared on the same reader before returning to the EPUB. The independent timer includes its final interval.

## Cleanup sequence

1. Keep the offline guards installed. Run _shared/stop.js, voices.js, then plugin-player/541-close.js with finish true. The shared close step erases the imported items and deletes only their fixture rows by library, key and Document ID. Require all four table counts zero.
2. Run counts.js. Record positions, deletions, documents and document_positions in that order. Record memoryDeletions and memoryDocuments independently. If memory records remain, use the authorized cleanup reinstall on this disposable session only. Verify the local XPI SHA-256 against READY. Through node scripts/test-zotero.mjs call "$session" run zotero_plugin_list, zotero_plugin_install with a JSON argument file containing the absolute path and profile fields, then zotero_plugin_list. Immediately run _shared/positions-gate.js. Require both READY hashes, all startup steps, folder off, idle and volume zero.
3. Run counts.js again, then plugin-lifecycle/update-audit.js. Inspect zotero_read_errors. Run exact.js twice as the last preference check. Reading positionSync again can recreate webdav.machineId. Reset runner state only after verification.

## Runs

2026-12-31, Zotero 11.0.1 on macOS, 1.18.3-beta4, [#666](https://github.com/xujialiu/Zotero-OpenReader/issues/666). All local kit scripts except notes.js ran in this pass. The controlled notes preference change did not exercise real Engine binding. Items 1–5 and 3.26 passed. A preliminary split rebuild gap of 103 ms did not recur. An earlier import preceded the empty DB helper, so that fixture was erased and the empty baseline rechecked. Document voices created on import were removed with their fixtures. A second long EPUB labeled epub-live supplied the final stop, cold playback and paused upgrade measurements. Zotero 10 was outside this assignment.

Cleanup 7 passed after the authorized second beta4 reinstall. Database counts stayed [0,0,0,0]. Memory deletions went from 3 to 0 and shared documents from 1 to 0. All 42 preferences and flags matched after exact.js. Four manifest version warnings, no plugin exceptions or dead objects.

2026-12-31, Zotero 10.0.12 on macOS, 1.18.3-beta4, [#666](https://github.com/xujialiu/Zotero-OpenReader/issues/666). All listed steps passed, including notes.js on 10 only. Controlled gaps 45/47/33 ms. PDF notes checked two pages with three mapper calls confined to block 0. Including initial SDT load gave a maximum 255 ms gap. With the 193 ms load separate, the gap was 39 ms and first request/playback 1313/1391 ms. Actual scrolling EPUB request/playback 59/114 ms. Cleanup cleared memory counts 3/1 to 0/0 with all tables empty and 41 prefs exact. Four manifest warnings and a host PlacesDBUtils load error, no plugin exception or dead object.

### Supplemental PDF comparison on an empty instance

| Script after shared baseline and offline setup | Check | Expected | params.args |
| --- | --- | --- | --- |
| open.js, notes.js twice, repairs.js | Fresh default reader | Both captured true, identical SDT, moving clock, reader closed | pdf-notes then pdf 12500 4 cold then pdf 12500 4 prepared then close |
| repairs.js, open.js, notes.js twice, repairs.js | Disable before attaching another reader | Both captured false, then close and restore values and flags | off then pdf-off then pdf 12500 4 cold off then pdf 12500 4 prepared off then close |
| open.js, notes.js twice, repairs.js | Repeat default on another fresh reader | Both captured true again | pdf-repeat then pdf 12500 4 cold then pdf 12500 4 prepared then close |

Run this sequence separately from the full pass. Follow the same cleanup. The two settings are readAloud.restoreSkippedLines and readAloud.joinSplitSentences. Check diagnostics.skippedLines for captured flags and a new repair timestamp. The forwarding probe returns the original promise. Each trial substitutes a fresh structure. In prepared mode the first loads entry and loadPulse precede the startup timer. The play field measures a positive Engine clock with synthetic silence, not audible output.

2026-12-31, Zotero 11.0.1, beta4, [#666](https://github.com/xujialiu/Zotero-OpenReader/issues/666). Supplemental baseline, item 2, 3.26 and 7 passed with the revised notes.js and repairs.js. Each of six trials checked two pages and made three mapper calls confined to block 0. Cold first beats with both repairs on/off/on were 204/33/165 ms. Separate prepared loads delayed a 5 ms timer to 228/6/167 ms. This implicates combined first-use scans, without separating their costs. All 42 preferences and flags matched after cleanup.

### 2026-12-31 · 1.18.3-beta5 · [Acceptance on #666](https://github.com/xujialiu/Zotero-OpenReader/issues/666#issuecomment-8245632694)

| Zotero | Controlled cold gaps PDF 96k / PDF 50k / EPUB 50k | PDF notes cold first / maximum | Prepared load pulse / total | Concurrent pulse / completion | EPUB POST / moving clock | Result |
| --- | --- | --- | --- | --- | --- | --- |
| 10.0.12 | 19 / 31 / 33 | 29 / 50 | 8 / 57 | 8 / 115 | 95 / 276 | 0, 1–5, 3.26 and 7 passed, 41 prefs exact |
| 11.0.1 | 81 / 37 / 23 | 38 / 56 | 9 / 71 | 8 / 114 | 82 / 139 | 0, 1–5, 3.26 and 7 passed, 41 prefs exact |

Times in ms. Both full passes used all main table steps, with repairs enabled. The separate switches-off comparison remains beta4 evidence. The first 10 native control sampled suspended despite an advancing clock. The revised play.js waits for both running and positive time, verified on the 10 retry and 11 pass. No measured heartbeat gap exceeded 100 ms. Both readers returned complete links to both concurrent callers. Both cleanup reinstalls cleared three in-memory deletions and one shared document, with zero database rows before and after.
