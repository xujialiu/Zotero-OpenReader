# Scripts: Reading position sync with duplicate readers

[Case](../../cases/position-sync.md) · [Checklist index](../../README.md) · [All scripts](../README.md)

**Partial kit, not a start-to-finish runner.** These are successful
verification steps retained from issue #206 plus the #128 filename
transition. The first #206 run's incomplete isolation, failed probes, and
unsafe restoration scripts were rejected in review. Do not reconstruct that
sequence from the scratch directory. Each run still needs verified setup
and cleanup.

| Script | Behavior and expected observation | Inputs in `Zotero.ZoteroTTSRun` | Last execution |
| --- | --- | --- | --- |
| `01-build-proof.js` | Installed bundle hash/markers and post-install isolation. For this run: bundle `78e40ee2…`, `recordPass` 3, `siblingSpeaking` 2, closed-reader marker 1; test destination matches, all three sync/backup switches off, volume 0 | `state.testUrl`; original settings already snapshotted privately | 2026-10-18, corrected build proof after the initial probe failed |
| `06-pause-once.js` | 6.11: pause the speaking first reader, wait quiet, resume. Require each transport's pause count +1, then +0 for two seconds; audio clock or segment advances after resume. Inspect the fields, not just `ok` | `state.readerA` (`itemID`, `tabID`); A is the first listed reader of this fixture, speaking; its duplicate is idle | 2026-10-18, p9 |
| `09-shared-item.js` | 6.12: after B's pause, stored position matches B, and the exact fixture's shared anchor names its sentence; stamp is this machine's | `params.documentId`; `state.readerA`, `state.readerB`; both live, B paused after speaking later | 2026-10-18 |
| `10-adopt-stable.js` | 6.13: a newer fixture-only native row is adopted, then remains unchanged for five ticks, queue empty and no new pause sync | `params.craftDelta` (default 60000); `state.fixture` (`lib`, `key`, `itemID`), A/B both paused; EPUB has at least six segments | 2026-10-18 |
| `12-close-verify.js` | 6.14: after B closes, its final position is correct and stable in memory and both files. This does not prove the close capture ran only once | `params.documentId`; `state.fixture`, live `state.readerC`, copied `state.finalB` (`pos`, `sentence`); B closed through the real tab-close path | 2026-10-18 |
| `13-skip-reopen.js` | 6.15: a backward skip records, stays stable, beats the previous stamp; closing C does not freeze A; a newly reopened reader records | `state.fixture`, paused `state.readerA`, idle `state.readerC`, copied `state.finalB`; no other speaker | 2026-10-18 |
| `14-filenames.js` | #128: legacy-only, divergent union, legacy→new, new→legacy, unchanged pass for desktop and shared pairs; verifies full canonical bytes, stamps, GET/PUT status, server-only snapshot carry and local non-adoption | `params.stubFilesDir`, `params.stubLog`, `params.loopbackURL` | 2026-11-22, r4 |
| `263-server.mjs` | #263: two isolated WebDAV folders with a request log and an injectable failure for the current desktop filename | `--state-dir <empty scratch directory>` | 2026-12-02 |
| `06-27-import-and-harvest.js` | #295 setup: import fixture-c PDF, harvest an included page-4 point from live SDT, close through Zotero, prove no local row; snapshot the native file | pageIndex 3, rect point, native row count unchanged | `fixturePath`, `fixtureTitle` | 2026-12-03 |
| `06a-erase-harness-attempt.js` | Recovery only: pause position sync, erase an unpositioned PDF after a harness timeout, restore the switch | native row count unchanged; switch on again | runner state | 2026-12-03 |
| `07-27-open-and-settle.js` | #295: reopen the unpositioned PDF and settle `reader-open` before seeding its peer Position | no local row and no remote item for the PDF key; `reader-open` outcome ok | `state.pdf` | 2026-12-03 |
| `08-27-stage-and-resume.js` | #295: stage page 4 and issue the first trusted Shift+Space in the same runner step | resume GET 200/344 B, pageIndex 3, one adopted; local System voice, volume 0 | `state.pdf.craftPos`, `state.pdf` | 2026-12-03 |
| `10-27-empty-remote-fallback.js` | #295 control: fresh PDF, empty native file staged immediately before the same key | GET 200/56 B, starts on pageIndex 0 with local System voice | `fixturePath`, `fallbackTitle` | 2026-12-03 |
| `08a-27-reset-harness-order.js`, `08b-minimize-verify.js` | Recovery: restore saved native file after an aborted setup, erase its fixture, verify the host minimizes | file byte-identical; native row count restored; `windowState` 2 | runner state | 2026-12-03 |

## Prerequisites and permitted changes

- Read the tester workflow and case first. Use the dedicated test WebDAV
  configuration, never the owner's normal folder. In this run its config
  held only the URL; a read-only request with the folder and all sync switches
  off returned HTTP 401. After that match and isolation were confirmed, the
  run used the settings-backup kit's authenticated in-memory DAV fixture on
  `127.0.0.1`; no profile credentials were reused.
- Copy `filename-server.mjs` to an empty scratch directory and run the copy
  with Node. It listens on an ephemeral loopback port and keeps `files/`,
  `port` and `requests.log` beside the copy. Stop the server after cleanup.
- For `14-filenames.js`, confirm that configuration locally with every
  switch off, then point Zotero only at the supplied loopback stub. Start
  with an empty stub `files/` directory and all settings sync/backup switches
  off. Supply the private pre-test `Zotero.__openReader128Snapshot` with
  `prefs`, `testURL` and `positionSync` for the cleanup. The probe uses generated IDs and never adopts local rows.
- Snapshot original preference values **and user-value presence**, all
  affected local position/document rows, and the test server files privately.
  Counts are not a substitute for row snapshots. Suspend and settle before
  switching destinations or installing a build; verify the destination.
- Use a newly generated EPUB and only that fixture's attachment identity and
  Document Id. Do not reuse this run's attachment, tab, or document IDs.
  Use a non-metered System voice and muted volume. Create the A/B/C topology
  and plain-data runner state required by the selected step before running it.
- Run through `_shared/run.js`; retain the current run's setup and cleanup
  methods when they have actually succeeded. These six steps are not the
  missing setup or cleanup. An `ok` field never replaces checking the
  case's expected values, transport outcomes, and restoration evidence.
- Mutations: pause/resume, fixture tab opens/closes/skips, sync-switch pokes,
  a crafted native position for the fixture in the isolated folder, and
  synthetic position JSON in the assigned loopback stub directory.
  The kit does not use native file dialogs, paid synthesis, or a Zotero quit.

## Cleanup gate

Suspend the folder and all sync/backup switches, close fixture readers via
real close paths, settle writes, and erase the fixture. **Erasing its Zotero
attachment does not erase its shared position.** Remove or restore the
fixture's native position, document mapping, shared position, and generated
tombstone from the local store using the verified run's restoration method.
Clear their in-memory counterparts too: disk-only cleanup is insufficient.
Verify the original test-folder bytes, original local rows, and original
settings before restoring automatic sync. Restore switch values last, then
verify no fixture item reappears after that sync. If recovery is incomplete,
leave sync suspended and report it; never call residual shared items harmless.

For #128, turn the folder and position switch off on loopback, remove only the
four synthetic files, verify the stub directory is empty, check the dedicated
URL locally with switches off, then restore the original URL and flags. The
shared server-only item is carried through the merge but is never adopted.

For #263, run `node 263-server.mjs --state-dir <empty scratch directory>`
and use `/dav/folder-one/` and `/dav/folder-two/` on its loopback port.
Set `/__control/folder-two/PUT?fail=1` to reject the current desktop
file's PUT, then call it with `fail=0` and wait out the 60-second retry
window before enabling position sync again. `/__control/status` records
rejected PUT counts. Use a disposable profile and suspend sync before
switching folders. Restore the original settings with sync off, remove
only the synthetic files, then stop the server and close the profile.

## Limits and rejected attempts

- 2026-11-22 remote preflight: the credential-bearing dedicated endpoint rejected read-only PROPFIND with HTTP 401. No folder or file was created there, and no further request was sent to it. This is separate from the following loopback run.
- A pre-run loopback control GET to `/__control` returned 404 and remains as the first stub-log entry; the five app sync passes used only the four `/dav/` filenames and received the expected responses.
- 2026-11-22 loopback attempts before r4: one runner used the wrong `Zotero.Prefs` scope and made no WebDAV requests; another had a tester-side expected device string mismatch after the first two stages. Both cleanups emptied the stub files and restored settings/local counts. Only the corrected successful revision is retained.
- No live fault injection was run. Partial PUT, network error/retry, and future-version freeze remain unit-only coverage per the verification brief.
- Sync counts, not the persistent `lastTrigger` value, identify a new pause.
- The initial audio context was suspended; p9 showed real audio progression.
  One duplicate's later output failed to progress; a fresh tab allowed the
  check to continue. This does not establish a general audio failure cause.
- Select the shared item by the fixture's Document Id. An item absent from
  the original test file can instead be an existing local document uploaded
  by the run. Clone positions before their reader closes.
- The live close result proves correct, stable position data, not once-only
  invocation. The original regression tests cover deduplicated close hooks.
- 6.12's later-speaking B/earlier-paused A arrangement was measured live;
  the reverse stale-paused arrangement is covered by unit tests, not a
  separately demonstrated live trace. 6.11's pause counts cover both orders.
- The first run's restoration uploaded one fixture item to the owner's
  shared file. Corrective recovery removed that exact item conditionally,
  preserved all 29 other items, removed the local fixture rows, and reloaded
  memory with sync off. The restoration sync then uploaded nothing and the
  fixture stayed absent. Full preference values/presence matched afterward.
- The original local baseline had counts only. No non-fixture adoption or
  writing was observed, but pre-existing native rows cannot be proven
  byte-identical against a snapshot that was never taken. The next run must
  take that snapshot. Unexecuted parameterized recovery scripts and failed
  attempts are not retained as reusable methods.
- #295's first harness revision called `diagnostics.position()` after staging
  the peer row. That diagnostic also runs the sampler, so it created a local
  PDF row before the key. The corrected runner stages and presses Shift+Space
  in one step; the server trace shows the resume GET and its body size.
- Final cleanup cleared the initially empty loopback file set and returned
  native rows/local entries to zero. The local shared Positions store still
  holds the two generated EPUB Document Id items and five deletion tombstones;
  the build has no removal path for those by design. All WebDAV use switches
  are off, and the disposable profile is released to main for disposal.

## Run

| Date | Build | Evidence and coverage |
| --- | --- | --- |
| 2026-10-18 | 1.16.12-beta4, `f4ccbbb`, Zotero 11.0-beta.1 on macOS | [Issue #206](https://github.com/xujialiu/Zotero-OpenReader/issues/206): 6.11 real pause +1/+1 then +0; 6.12 eight stored positions follow B, shared anchor matches; 6.13 adoption survives five ticks; 6.14 final captured position stable; 6.15 backward skip/survivor/reopen record. Limits and the corrective recovery above qualify the result. Shutdown remains unit-tested, not run live. |
| 2026-11-22 | 1.18.0-beta2, READY XPI `f306e6f7021cbe302c4ae23d12754bf23b9c2a0c0b68b342efbda8e420b22c6b`, bundle `0e83427c7e16501225ad9048568cbb06376460dc96e80a4a1b1409602f8507c3`, Zotero 10.0.9 on macOS | [Issue #128](https://github.com/xujialiu/Zotero-OpenReader/issues/128), evidence returned to main session (no issue comment by tester): five passes, 20 GET/10 PUT total; legacy-only GETs 404/200 and new-name PUTs 201; divergent merge PUTs all four names; legacy→new and new→legacy each PUT only the changed peer; unchanged pass 4 GET/0 PUT. Full bytes matched at every stage; desktop winning timestamps were `1795334795023, 1795334795028, 1795334795033, 1795334795038, 1795334795048, 1795334795058`; shared winners by stage were `1795334795108, 1795334795308, 1795334795408, 1795334795508`, with server-only stamp `1795334795020` carried. No local adoption; loopback files emptied and effective settings/local baseline restored. Release target per direction: 1.17.3; tested bundle unchanged. |
| 2026-12-03 | 1.17.7-beta3 (`ab6432…` XPI; installed bundle `6c9a5b2b…`), Zotero 10.0.9 | #295 / 6.27 PASS: first resume GET 200/344 B, pageIndex 3 (page 4), `resume` outcome ok and 1 adopted. Empty-file control: PUT 204/56 B, first resume GET 200/56 B, reading began on pageIndex 0. Volume 0; local System Daniel. Initial loopback file set empty, cleared after the run; local native rows returned to 0. Two generated shared EPUB items and five tombstones remain locally by design for main disposal. [#295](https://github.com/xujialiu/Zotero-OpenReader/issues/295#issuecomment-7371174018) |
