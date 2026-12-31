| Script in order | Check | Expected | params.args |
| --- | --- | --- | --- |
| _shared/positions-gate.js | Installed identity and isolation | Match READY hashes, all steps OK, idle, muted | — |
| plugin-player/541-base.js, plugin-lifecycle/update-db.js, _shared/offline.js | Snapshot and block both transports before import | Empty DB and library, loopback Compatible only, guard bound | issue 541 for shared harness |
| open.js | Select or import a disposable fixture and load SDT | Manager, installed mapper and patch ready | pdf |
| cold.js | Controlled request through view update, then late start | 96,000, index 0 then 95,968 | pdf 6000 16 |
| cold.js | Two PDF panes, notes on then off | 50,000, index 0 then 49,992, page 2499 in both, fresh list after change | pdf 12500 4 split |
| open.js, cold.js | EPUB and controlled starts | 401 original blocks, 50,000 synthetic Segments, index 0 then 49,992 | epub then epub 12500 4 |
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

## Cleanup sequence

1. Keep the offline guards installed. Run _shared/stop.js, voices.js, then plugin-player/541-close.js with finish true. The shared close step erases the imported items and deletes only their fixture rows by library, key and Document ID. Require all four table counts zero.
2. Run counts.js. Record positions, deletions, documents and document_positions in that order. Record memoryDeletions and memoryDocuments independently. If memory records remain, use the authorized cleanup reinstall on this disposable session only. Verify the local XPI SHA-256 against READY. Through node scripts/test-zotero.mjs call "$session" run zotero_plugin_list, zotero_plugin_install with a JSON argument file containing the absolute path and profile fields, then zotero_plugin_list. Immediately run _shared/positions-gate.js. Require both READY hashes, all startup steps, folder off, idle and volume zero.
3. Run counts.js again, then plugin-lifecycle/update-audit.js. Inspect zotero_read_errors. Run exact.js twice as the last preference check. Reading positionSync again can recreate webdav.machineId. Reset runner state only after verification.

## Runs

2026-12-31, Zotero 11.0.1 on macOS, 1.18.3-beta4, [#666](https://github.com/xujialiu/Zotero-OpenReader/issues/666). All local kit scripts above ran in this pass. Items 1–5 and 3.26 passed. A preliminary split rebuild gap of 103 ms did not recur. An earlier import preceded the empty DB helper, so that fixture was erased and the empty baseline rechecked. Document voices created on import were removed with their fixtures. A second long EPUB labeled epub-live supplied the final stop, cold playback and paused upgrade measurements. Zotero 10 was outside this assignment.

Cleanup 7 passed after the authorized second beta4 reinstall. Database counts stayed [0,0,0,0]. Memory deletions went from 3 to 0 and shared documents from 1 to 0. All 42 preferences and flags matched after exact.js. Four manifest version warnings, no plugin exceptions or dead objects.
