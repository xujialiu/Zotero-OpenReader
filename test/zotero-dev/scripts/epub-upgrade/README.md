| Script | Check | Expected | Params |
| --- | --- | --- | --- |
| baseline.js | Snapshot, startup, isolation, voice | 33 steps, no failures, zero readers, rows and tombstones, Samantha, muted | — |
| import.js | Standalone copies, voice memory | 11 imports, every startup step OK | dir, book (comma-separated aliases) |
| open.js | Selected idle EPUB and rendered view | ready, positive geometry | book |
| player.js | Open Player, pause if necessary | Samantha, Play ready | book |
| audio.js | Inline audio probe, close Player | running, advancing clock (0.032 to 0.581 s on beta5), 5 Segments | book |
| select.js | Visible selection | 36 characters for intro, 12 for tide, 35 for jump | book, action (intro, tide, jump or private section number and offset separated by comma) |
| play.js | Embedded Play or trusted Shift+Space, Engine samples, saved target, view, rendered Highlight and pause | see sequences below, advancing clock, current live controller, active and saved agree at pause | book, action (play-N, key-N or jump-N for N starts) |
| capture.js | Compare active, expected and stored | paused, no selection, 19 or 10764 segments | book, action (expected baseline index) |
| close.js | Close tab | closed | book |
| evidence.js | Remove or restore only the synthetic companion | same local row, paired false then true | action (withhold or restore) |
| retain.js | Complete pack request or close Player | idle, no selection, saved only on previously played books | book, action (idle or close) |
| gate.js | Immediately before and after install | all steps OK, folder off, muted, unchanged reader, manager, analysis, list, view and saved target, no playback, two adopted controllers | book (comma-separated retained aliases), action (before or after) |
| pick.js | Select existing tab | same reader, no playback | book |
| skip.js | Skip one sentence at a time while paused | clock unchanged, active and saved agree at pause | book, action (count) |
| idle-state.js | Inspect idle native and plugin state | stored true, no active session, same chapter | book |
| idle.js | Optional wait for native saved field | plugin target remains stored even if native field absent | book |
| endpoints.js | Check combined range in repaired mapper | neither endpoint maps, first term in same list | book, action (recovered index) |
| inline.js | Compare current returned pack and disk | 644 bytes each, byte-identical | book |
| notice.js | One trusted key with companion absent | visible expected prompt for about 5 s, no playback, movement or overwrite | book |
| cleanup.js | Close, erase, restore named preferences | Players closed, imports gone, zero rows and pending writes | — |
| records.js | Remove residual disposable records by fixture key | four counts zero | — |
| final.js | Compare prefs, window, logs and sync, restore debug | 17 matches, idle, no readers or settings | — |
| console.js | Date any permission or wrapper errors | zero | — |
| release.js | Retry minimize and confirm restoration | compare actual state separately from geometry | — |

## Optional diagnostics

| Script | Check | Expected | Params |
| --- | --- | --- | --- |
| inspect.js | Mounted chapter before selecting prose | list present and nonempty preceding paragraph | book, action (section index) |
| inspect-retained.js | Manager, pack promise and Play ownership | live manager, retained promise, own method possible | book (comma-separated aliases) |
| audit.js | Retained reader after an unexpected Play | compare collection identity, controller, logs and errors privately | book |

## Before you start

- Follow [the case](../../cases/epub-upgrade.md) on a fresh, empty
  disposable Zotero 11.0.1 READY with an English UI, library 1 and
  macOS System Samantha. Keep both paid tiers, sync and WebDAV off.
  Set plugin volume to zero before any playback. Stop if isolation,
  empty tables, startup, voice or fixture identities cannot be verified.
  Use the session helper for every call, ping first, list and verify installed
  hashes. Use [run.one](../_shared/README.md) with kit epub-upgrade and one
  shared state. Save each full result privately before repeating a script.
  Check inner errors and actual starts even when transport succeeds.
- Generate the [short books](../../../fixtures/epub-upgrade/build.py)
  with distinct `--copy` numbers and the
  [inline control](../../../fixtures/epub-descriptions/build.py) with
  `--inline`. Import from a private directory with the single alias list
  `inline,1,2,3,4,5,6,7,A,B,C`. Each file is named `<alias>.epub`.
  Supply three authorized long copies with distinct document identities
  and the selection coordinates privately. A stays open, B closes on
  prose and C closes on merged terms. Check all 11 identities.
- Only fixture tabs, views, speech, local records, the named preferences,
  debug store and test window may change. Use trusted fixture arguments
  only. Runner results can contain selectors, settings and log details.
  Keep them private and report only counts, indices and comparisons.
  Never import a personal original or reuse a persistent profile.

## Rebuild the starting XPI

From the repository root with Node 22, export the old sources to a fresh
directory. This keeps the candidate XPI intact.

```sh
set -e
mkdir -p .tmp
base=$(mktemp -d "$PWD/.tmp/epub-baseline.XXXXXX")
git archive --format=tar 69d23a1ebc301dd7c5098017798b9bc7e3f17aa3 > "$base/source.tar"
tar -xf "$base/source.tar" -C "$base"
(cd "$base" && npm ci && npm run build)
shasum -a 256 "$base/build/Zotero-OpenReader.xpi" "$base/addon/content/zotero-tts.js"
```

Give the preparer this 1.18.7-beta XPI and the newly measured hashes.
The build embeds its own local timestamp. Check the installed baseline
against these hashes. Verify the candidate separately after installation.

## Run order

- Run baseline, import, open inline, player and audio. Keep that tab.
  For 1, 2, 5, 6 and the two closed long controls use open, player,
  select, play, capture and close. Use two starts for the merged targets,
  one for prose or tide. Expect 11 then 12, 11 alone, 16 for tide,
  or 1941 then optionally 1942 for the long fixtures.
  Compare matching paired timestamps and selectors on settled SQLite
  snapshots including WAL. Use only the disposable database. Check file
  and native pack hashes throughout. The Position diagnostic samples the
  reader, so use it outside time-sensitive observations.
- Withhold 5 after closing it. Retain inline and newly opened 3 with idle.
  Seed 7 like 2 but retain with close instead of closing its tab.
  Seed 4 and the last long copy like 2, keeping both tabs paused.
  Run gate before with `inline,3,7,4,A`, install once in place, list,
  run gate after and verify startup and installed hashes. Use the normal
  embedded Play button for Play actions. Never call the prototype directly.
- Use play-4 on the still-selected long copy, then pick 4 and play-4.
  Require changed analysis and collection, 11196 segments and 1992–1995
  or 34 segments and 16–19. Compare the complete definition and list.
  Match the spotlight range to the Segment and the visible rectangle centers
  to the rendered SVG bounds. Check currentIndex only while playing.
- Pick the long copy, skip 3, check saved introduction, close.
  Reopen this and each prose control in turn. Check idle-state and disk
  before key-3. Require 1992–1994 or 16–18 by normal lookup.
  Reopen both merged controls with key-2. Require null native lookup,
  1993–1994 or 17–18. Run endpoints before closing. Repeat key-2 on
  6 for 29–30. Check the first saved target and disk on pause and close.
- Run inline. Pick 3, open Player, select intro, play-4. Pick 7, reopen
  Player and play-4. Both play 16–19. Skip 1 to 18, select jump,
  jump-1 to 25. Retain with close, reopen Player, select intro and play-4.
- Open 5, confirm local row intact and companion absent, run notice,
  close and recheck both. Restore with evidence. On interruption restore
  any withheld companion before teardown. Use evidence.js only on 5.
  Run cleanup, then verify no readers, imports, pending writes or
  unrelated keys before records.js deletes residual fixture records.
  If the keys cannot be confirmed, skip deletion and report the gap.
  Verify all four tables, run final and console, review bridge errors
  and run release. Reset the runner after all checks. Report residual
  in-memory state and confirm disposal separately.

## Limits and runs

- 2027-01-02, Zotero 11.0.1, 1.18.7-beta3, `9737cd2d`. Baseline 0
  and item 1 passed. Item 2 failed on the retained long reader with
  the old list. The remaining checks were NOT TESTABLE after the stop.
  Playback 3.26 passed. Cleanup 7 was partial. The three optional
  diagnostics above last ran here.
- 2027-01-02, Zotero 11.0.1, 1.18.7-beta5, `fffc424d`. All 24 scripts
  in the first table last ran here. Baseline 0, items 1–7 and playback
  3.26 passed. See the [upgrade results](https://github.com/xujialiu/Zotero-OpenReader/issues/695#issuecomment-8289290391)
  and [resume results](https://github.com/xujialiu/Zotero-OpenReader/issues/696#issuecomment-8289291059).
  The notice lasted 5,007 ms. No playback occurred in 191 samples.
  Cleanup 7 was partial. All 17 preference values and flags matched.
  All four tables were empty. Eleven tombstones, eleven identities and
  ten shared items remained in memory until disposal. Both runs left
  the window in state 3. Process exit and directory removal were confirmed.
- One idle native saved field stayed empty despite an intact plugin
  Position. Check plugin and disk state before the single trusted press.
  The direct range can be null even with a matching rendered spotlight.
  Engine sampling cannot exclude events between observations. No
  subjective listening checks were performed.
