| Script | Check | Expected | Params |
| --- | --- | --- | --- |
| baseline.js | Snapshot preferences, flags, tab, errors and debug state | ok, zero rows and readers, System Samantha, folder off, volume zero | — |
| open.js | Import and open the list | Ready and selected | root, book terms |
| pack.js | Materialize disk, reader and two chrome packs | 50 characters in three blocks on disk, 111 in seven in the reader and both calls, stable hashes, sourceMatches | root, book terms |
| player.js | Choose System and press the embedded Play button if idle, then pause | Active and paused, System ID, seven texts in case order | — |
| play.js | Resume and sample the Engine and original EPUB view | Harbor, A sheltered place for boats., Beacon in order, advancing clock, exact displayed sentence with rectangles | — |
| open.js, pack.js | Repeat with the inline control | 117 throughout, identical twice, stable hashes | root, book inline |
| cleanup.js | Close both readers, erase items, restore preferences and debug, review errors | Fixtures gone, zero rows, selected tab, all matches true, folder off, idle, no plugin errors | — |
| records.js | Clear residual fixture records from the disposable database | Four zero counts | — |

## Before you start

- Use only an empty disposable macOS profile with library 1 and a fresh
  shared runner. Follow [baseline 0](../../baseline.md), verify READY
  hashes, WebDAV isolation, plugin list and startup through the session
  helper. Capture bounds and tab before minimizing. Keep both Zotero
  tiers off.
- Generate both files per the [case](../../cases/epub-descriptions.md)
  under `.tmp/zotero-dev/epub-descriptions/`. Use
  [the shared runner](../_shared/README.md) in one-script mode with kit
  `epub-descriptions`. Set `root` to the absolute repository path. Keep
  state across calls. Save the terms pack result before the inline
  control overwrites it.
- Close the terms Player with `toggleReadAloudPopup(false)` after play.
  Run cleanup even on interruption. Before running `records.js`, verify
  that the document keys in the debug log exactly match the two imports.
  It deletes database rows by those keys. Skip it if identity is uncertain.
  Check errors, flags, geometry and folder before resetting the runner.
  The main session disposes of the profile after the driver releases it.

## Limits

Earlier probes reversed the digest arguments and expected opening the
Player or activating the manager alone to populate Segments. The tested
path uses the embedded English Play button. Voice quality is untested.

## Runs

All scripts last ran on 2027-01-01 at `08bfc21f` on Zotero 11.0.1 with
1.18.7-beta2. [Items 1–3 passed](https://github.com/xujialiu/Zotero-OpenReader/issues/694#issuecomment-8283165532).
Cleanup 7 was partial before disposal. The host was hidden but reported
windowState 3. All four database counts reached zero. In-memory document
and tombstone counters survived until the disposable instance closed.
The process and session directory were confirmed gone.
