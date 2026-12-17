| Script in order | Check | Expected measurements | Params |
| --- | --- | --- | --- |
| base.js | Snapshot, debug, isolation | 0 readers and rows, folder false, three switches false, volume 0 | — |
| open.js | Settings and fixture initialization | Unchecked beta checkbox, passage warning, manager ready | epub |
| off.js | Pause local voice and save original positions | 15 segments with CFIs, epubTables null | — |
| guard.js | Cancel then close and continue | paused/off then inactive/on | — |
| on.js | Automatic playback and Engine | 8 retained, skipped 7, running clock advances, title to original index 7 CFI, Prefetch 2–6 | — |
| nav.js | Paris start, Layout jump, skips, Final jump | 2, 4, 2→1→2 for each unit and playback state, ended true | — |
| notes.js | Both note switches, prepared speech, jumps | 7 retained, 7 table segments skipped, 1 note skipped, 1 marked, Keep 1 then here., both jumps to 4 | — |
| restore.js | Close, erase, remove generated file and restore | all same, rows 0, no item or reader, minimized, no new errors | epub |

## Before you start

- Use the READY disposable instance and its session helper. Ping, verify
  WebDAV is off and idle, then check the build and startup. Start with
  an empty library, no readers or Settings, a minimized window and
  muted System Samantha as the default and remembered voice. Disable
  paid providers.
- Generate a new scratch file with
  `python3 test/fixtures/epub-tables/build.py <output.epub>`.
  Pass its absolute path as `epub` throughout. Cleanup deletes it.
- Run one row at a time with the [shared runner](../_shared/README.md)
  and inspect each result. Let the EPUB render after `open.js`.
  The next step minimizes the window again.
- Keep runner state until restoration finishes. Always clean up after
  import, including on failure. Check errors, Position rows, tab and
  bounds, voice and preference flags, then reset the runner.
- Playback uses the fixture only. The kit changes debug storage,
  Settings, the fixture voice and Position, audio caching and the
  three EPUB switches.

## Limits

- Source CFIs and Engine state establish location. Subjective pacing
  and visual tracking are outside this check.
- An early pause before an active Segment caused a probe timeout.
  The retained script plays through the reference into the title.
  Navigation waits for the Jump target to become active.

## Runs

All eight scripts last ran on 2026-12-17 at `2bb58e8`, 1.17.8-beta4
on Zotero 10.0.11 for macOS. Items 1–5 and cleanup passed.
[Verification table for #308](https://github.com/xujialiu/Zotero-OpenReader/issues/308#issuecomment-7800827343)
