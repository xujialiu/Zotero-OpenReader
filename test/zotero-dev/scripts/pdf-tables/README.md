| Script in order | Check | Expected measurements | Params |
| --- | --- | --- | --- |
| base.js | Snapshot named prefs, debug, errors, host and Position before upgrade | 0 rows, no readers/settings, folder off and idle, volume 0, System only, PDF switches off | — |
| open.js | Configure silent voice, inspect help, import and open | Unchecked beta switch mentions identifiable headings and notes, manager ready | pdf, url |
| off.js | Pause and save original Positions | local::af_fake, 13 pieces from 11 blocks, first table 238/236/221 characters, pdfTables null | url |
| on.js | Start opening reference, compare source and Highlight rectangles | 7 skipped, 4 retained matching off indices 0/9/10/11, running clock, pages 0→1, both same and shown | url |
| nav.js | Start at title, Jump from opening into continuation, heading and note, Skip and end | All reach 1, four round trips 1→0→1, final table ended and not playing | url |
| notes.js | Enable footnote skipping after close | 4 published, 7 skipped, 2 pages checked, 1 omitted, Jump to index 3, matching Highlight | url |
| restore.js | Close, erase, restore named prefs with memory last, debug and geometry audit | 18 true, document voice cleared, no rows/item/windows except minimized library, review errors and log | — |

## Before you start

- Use the prepared disposable bridge and [shared runner](../_shared/README.md).
  Ping, verify WebDAV isolation, list plugins and check hashes and startup.
  Require an empty disposable library, Local disabled with Kokoro and
  empty headers, paid voices disabled and volume zero. After any upgrade
  recheck plugin list, startup, hashes and folder before opening.
- Generate the English PDF with `python3 test/fixtures/pdf-tables/make_fixture.py
  --detached-header <output.pdf>`. Start the silent server with
  `ZTTS_FAKE_PORT=<unused-port> node test/zotero-dev/scripts/engine/238-05-fake-kokoro-server.mjs`.
  Pass absolute pdf and url `http://127.0.0.1:<port>` to one() with kit
  pdf-tables. Review each result before continuing. Keep the same runner.
- Restore the window for PDF geometry. After import always run restore.js,
  check zotero_read_errors, retain results, reset the runner, remove the
  generated file and stop the silent server.

## Limits

- A first popup with empty prior memory stayed idle even after picking
  the listed voice. If off.js times out with inactive manager and no
  segments, confirm local::af_fake is selected, close the popup with
  `state.tables.internal().toggleReadAloudPopup(false)` and rerun off.js.
  No second fresh launch was exercised.
- guard.js belongs to the older optional guard check. It expects an open
  settings window and is outside the #409 sequence.

## Runs

2026-12-24, 1.17.9-beta4 at 7d69a13 on Zotero 10.0.11, [verification table for #409](https://github.com/xujialiu/Zotero-OpenReader/issues/409#issuecomment-8029495208).
All seven listed scripts last ran here. Baseline, 1, 3, 4, 5 and cleanup passed.
The first popup required the recovery above.

2026-12-17, 1.17.8-beta3 at 2bf30fb on Zotero 10.0.11.
guard.js last ran here. Item 2 passed.
[Verification table for #307](https://github.com/xujialiu/Zotero-OpenReader/issues/307#issuecomment-7798278301)
