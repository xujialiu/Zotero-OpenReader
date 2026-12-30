# Scripts: start Read Aloud at a text selection (issue #105)

[Case](../../cases/selection-start.md) · [Checklist index](../../README.md) · [Shared runner](../_shared/README.md)

| Script | What it checks | Expected output | Params read |
| --- | --- | --- | --- |
| `00-baseline.js` | Preferences, user flags, open readers, selected tab, settings window and debug state | Snapshot with secret-bearing strings represented by presence and length | none |
| `01-close-preferences.js` | Closes settings before installation | `closed: true` when it was open | none |
| `02-startup-owner-resolver.js` | Startup identity and read-only resolver on the requested owner attachment | Startup has no failed steps; owner boundary calls resolve to the `That said,` segment; correction counters advance | `ownerKey` |
| `03-mute-disable-sync.js` | Test mute and temporary sync/backup switches | Volume `0`; three WebDAV switches `false`; prior values retained in state | none |
| `04-import-fixtures.js` | Imports fresh PDF and EPUB attachments | New item IDs and keys | `fixturesDir` |
| `05-open-pdf.js` | Opens the PDF fixture and waits for the reader manager | PDF view, manager and reader ready | state fixtures |
| `06-pdf-selection.js` | PDF mapper selections at a non-first shared sentence boundary, closed starts, paused starts, no-selection resume and playing pause | First new controller targets the shared-boundary sentence for opening word, first character, middle word and cross-sentence selections; no earlier new controller targets a wrong segment; pause keeps position and no-selection resume stays in place | state fixtures |
| `07-open-epub.js` | Opens the EPUB fixture and sets scrolled flow | EPUB view and manager ready | state fixtures |
| `08-epub-selection.js` | DOM selections, closed starts and paused first-character restart | First observed active segment equals the selected sentence; real DOM target is present | state fixtures |
| `09-close-erase-fixtures.js` | Closes fixture players/readers and erases only the fresh items | `left: 0`, `erased: true`, no teardown error | state fixtures |
| `10-restore-audit.js` | Restores values and flags, selected tab and debug storage; audits owner readers | Restored values equal baseline; owner sessions equal baseline | state baseline |
| `662-base.js` | Disposable baseline before install | Empty readers, zero rows, sync off, System only, mute, idle transports | none |
| `662-open.js` | Set default and legacy voice, import EPUB, load mapper | Three live patches, remapped 0 | root |
| `662-keys.js` | Real ranges and popup, trusted Shift+Space, first manager call | Native 0/3/3, installed 1/5/5, +1 each, separate popup 5 and +1 | inline state |
| `662-close.js` | Item 3.26 and baseline audit | closed, erased, zero readers and rows, equal flags and values, no new plugin errors | inline state |

## Before you start

- Item 6 uses **only** the four 662 scripts, in order. Use an empty disposable
  READY with System enabled, both metered tiers off, volume zero and all sync
  and upload switches off. Build with
  `python3 test/fixtures/selection-start/build.py .tmp/selection.epub`.
- Use `node scripts/test-zotero.mjs call "$session" TOOL` throughout.
  Ping and run base with the [shared runner](../_shared/README.md).
  Inspect flags in base key order. List, install, list, verify startup,
  installed hashes and folder off before open. Use separate run IDs with
  kit selection-start and keep state. Check each inner result before proceeding.
  Run close even on failure, check errors, then reset. The host is restored
  for rendering and focused for input. Muted System audio only.
- The steps below cover the older #105 group (00–10).

- Run `zotero_ping`, list plugins, and prove the installed bundle by its
  SHA-256. Install the requested beta build, list plugins again, then run the
  startup diagnostic before opening or changing a fixture.
- Run the baseline first and keep the owner readers read-only. The owner PDF
  is used only by the resolver script; it is never played, paused, closed or
  repositioned.
- Use `test/fixtures/fixture-a.pdf` and
  `test/fixtures/return-key/return-key.epub`. The import script generates
  timestamped titles and stores the item IDs in runner state.
- The preparation script sets plugin volume to zero and disables position
  sync, settings upload and settings sync. It restores the exact values and
  user flags in the final audit, with volume restored before the sync switches.
- A fixture player may synthesize through the configured voice while muted.
  A suspended AudioContext makes natural advancement NOT TESTABLE; resolver
  and first-active-segment evidence still runs.
- Start the group with `kit: 'selection-start'`, the script order above,
  `params: { ownerKey: '<loaded owner attachment key>' }`, and a run ID
  containing the date and installed build. Reset the runner state after
  collecting the final audit.

## Limits

- #662 setup attempts stopped on missing default voice and cross-realm
  array access in the observer. Set both voice prefs and use Reflect.apply.
  The retained popup lookup follows the three keys and counts separately.

- Trusted key return values prove event delivery, while the hook and manager
  state prove the first active segment. Human hearing and highlight motion are
  outside bridge verification.
- The PDF selection uses the reader view's native selection range state with
  positions produced by the real PDF mapper. EPUB selections use a real DOM
  `Range` and the view's selection popup path.
- Unknown and malformed resolver positions are observed read-only; malformed
  structures, mapper throws, upstream fixes and prototype restoration remain
  unit-test concerns.
- If a script fails, stop the pass, record the failed line and clean up the
  fixture manually through the bridge before rerunning. Do not reuse a
  baseline after an interrupted run.
- An early EPUB revision (18:37) closed a reader while its first selection
  requests were still settling and produced six plugin dead-object lines.
  Their stack went through `wrapForWindow` in the plugin's pause, volume and
  text-settings attachment callbacks (`content/zotero-tts.js:13252`), after
  the fixture tab had already been torn down. The corrected revision waited
  for the target controller, restored temporary hooks, and only then closed;
  the corrected rerun and both later passes produced no new plugin
  dead-object line. Those six lines remain a failed-attempt limit, not a PASS
  row.

## Runs

| Run | Issue comment | Items |
| --- | --- | --- |
| `2026-09-14-1.12.8-beta4-selection-start-final` | [#105 evidence](https://github.com/xujialiu/Zotero-OpenReader/issues/105#issuecomment-5662809551) | startup, owner resolver, PDF 8/8 selection starts plus pause-in-place, EPUB 3/3 starts plus paused restart, cleanup and owner/state restoration PASS; no new plugin error or dead-object line in the final run; natural audio advancement and human hearing were not assessed because the fixture run was muted |
| `2026-09-14-1.12.8-beta4-selection-start-boundary-pdf` | [#105 evidence](https://github.com/xujialiu/Zotero-OpenReader/issues/105#issuecomment-5662809551) | target index 1 shared predecessor boundary `[0,0,32]`; PDF 8/8 starts, first-active traces and new-controller traces PASS; no-selection resume and playing pause PASS; owner/preferences/debug restoration PASS |
| 2026-12-30 1.18.3-beta 044d946e, Zotero 10.0.11 | [#662 evidence](https://github.com/xujialiu/Zotero-OpenReader/issues/662#issuecomment-8209112047) | 662-base/open/keys/close last run, baseline, item 6 and 3.26 PASS |
