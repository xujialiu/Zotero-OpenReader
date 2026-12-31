[Checklist index](../README.md) · [Scripts](../scripts/document-positions/README.md)

## The Positions File shared with OpenReader (issue #126; 1.13.2)

**Items 19, 20 and 22 use simulated files. Item 21 keeps WebDAV off.**
For items 1–18, use the test WebDAV folder (`MEMORY/testing.md`),
never the owner's own, under the same switch as the plugin's own positions
file (`Sync reading positions between computers`): every crafted item and
every test file deleted from the server at the end, the switch restored,
every tab closed. The file is
`openreader-positions.json` (docs/spec/SYNC-FORMAT.md, section 6): items keyed
by Document Id, canonical compact JSON, nothing ever removed. The fixture
is an EPUB of the run's own — never a user document — and nothing plays
out loud: the simulator rule applies to the desktop too, volume down before
the first Read Aloud. Diagnostics: `Zotero.ZoteroTTS.diagnostics.positionSync()`
(`shared.documents`, `shared.transport`), `.position()` (`database`, `store`),
`.settingsFiles()`; the log lines are grepped for `[zotero-tts]`.

### 1

1. **Schema 4 at startup.** `position()` → `database.userVersion` 4,
   `store.schemaVersion` 4, `store.state` `open`, `database.rows` the
   count from before the update (nothing lost); `positionSync().shared`
   present with `file` `openreader-positions.json`, `documents.documents` a
   number, `transport` a stats object.

### 2

2. **The upgrade backfill** runs once before the first sync with the switch
   on: the log has `document ids backfilled: N named, M not, of K EPUB
   rows` with K the EPUB attachments that had a row, and one
   `document id for <lib>/<key>: <bytes> bytes read, <ms> ms` per named
   row — record the line for 仙逆 (34,453,009 bytes), the measurement the
   notes still lack. `shared.documents.documents` equals N afterwards;
   `unnamed` equals M; a second sync logs no backfill.

### 3

3. **Capture.** Open the fixture EPUB, Read Aloud two sentences, pause:
   `shared.documents.items` ≥ 1 within a tick; after the next sync the
   file (GET it) holds one item whose `id` is the fixture's Document Id —
   computed independently with `node -e` over `src/core/document-id`
   (`documentIdOf(bytesAsArchive(readFileSync(path)))`) — whose `locator`
   matches `^epubcfi\(/6/\d*[02468]!(/\d*[02468])+\)$` (no `[`, `:` or
   `,`), whose `anchor.exact` is the sentence the player showed, and whose
   `stamp.device` is this machine's id (`settingsUpload().machine`).

### 4

4. **Upload only on change, and carry-through.** With the file in place, a
   sync with nothing new (open and close a tab) → `shared.transport`:
   `lastOutcome` `ok`, `uploaded` false. Put an item with `format` `pdf`
   and a fresh id into the file by hand (canonical order is not required
   of the hand edit): the next sync uploads (`uploaded` true, `carried` 1)
   and the file still holds the pdf item, byte-identical fields, in id
   order. `settingsFiles()` lists the file.

### 5

5. **Adopt a phone's item and resume from it.** Craft an item for the
   fixture with `stamp.at` above the file's current one, `stamp.device`
   `iPhone-test`, the locator of a paragraph later in the book (an element
   CFI taken from `_sdt.mapper._blockEntries[i].path`) and `anchor.exact`
   equal to that paragraph's second sentence. Put it in the file, open or
   close a tab: `shared.transport.adopted` 1, `shared.documents.adopted`
   1, the log `… 1 adopted`. Then Shift+Space in the fixture's tab: the
   log shows `shared position sync (resume)` before `resumed from the
   shared position of iPhone-test: exact`, and the player's segment is
   that second sentence — not the paragraph's first, which is what the
   bare locator would have given. `transport.adopted` is per run: a later
   sync that takes nothing resets it to 0, while `documents.adopted` (the
   session's count) and `transport.lastAdoption` (when and how many, last
   time anything was taken) keep it (observed 2026-09-21).

### 6

6. **An item that cannot be found falls back and says so.** Craft an item
   newer again whose `anchor.exact` is a sentence not in the book: Shift+Space
   → the toast `The place reached on your other device was not found in
   this copy; resuming from this computer's last sentence.`, the log
   `shared position from iPhone-test not resolved: …, not-found`, and Read
   Aloud starts at this machine's own last sentence.

### 7

7. **A pause syncs at once.** Read Aloud playing; pause: within about
   2 s (the sampler's half-second tick plus one round trip) the log shows
   `position sync (pause)` and `shared position sync (pause)`, and both
   transports' `lastTrigger` are `pause`. Two pauses 3 s apart produce two
   pairs, each within about 2 s of its pause. Until 1.16.3 a quiet period
   held both files back ten seconds and folded the two pauses into one
   pair (issue #161); the numbers in the kit's `19-pause-timing.js` row are
   from then. Not yet run live since the change: the owner waived the live
   verification of #161.

### 8

8. **A row from before this build gets its item on open.** For an EPUB
   read aloud before the update (a `positions` row, no item): open its
   tab → within a few seconds `shared.documents.items` rises by one and,
   after the next sync, the file's item for it carries `stamp.at` equal to
   the row's `ts` (compare with `position().readers[i].stored` timing or
   the row), with `anchor.exact` the sentence the row named. No error line
   from `deriveSharedFromNative` in the log (2026-09-21's beta5 threw
   `sdt.mapper.sourceToSDTPosition is not a function` here: the mapper is
   an Xray wrapper, waived since beta6).

### 9

9. **A newer version is left alone.** Replace the file with
   `{"format":"xujialiu-positions","version":2,"items":[]}`: the next sync
   → `shared.transport.lastOutcome` `error`, `lastError` naming `version
   2`, `uploaded` false and `adopted` 0 by construction (an erroring run
   reports its own numbers; `remoteItems`, `carried`, `dropped` null);
   the plugin's own positions file keeps syncing (`transport.lastOutcome`
   `ok`). Restore the file afterwards.

### 11

11. **The player's play pulls first.** With the fixture playing, pause it
    from the player; craft an item newer than the file's, `stamp.device`
    `iPhone-test`, for a later paragraph's second sentence (as in item 5),
    put it in the file; press the player's play: the log shows `shared
    position sync (resume)` (and `position sync (resume)`) before
    `resumed from the shared position of iPhone-test: exact`, the segment
    that speaks is the phone's sentence — not the one the pause left —
    and the player shows playing (`_readAloudManager.paused` false), with
    no second toggle: it does not fall back to paused. A second press on
    play within the two seconds does nothing extra. With the item's
    `anchor.exact` a sentence not in the book instead: the toast of item 6,
    then play continues from the paused sentence.

### 12

12. **Play with sync off is immediate.** Switch off, pause, press play:
    playback continues at once from the paused sentence, and the log has
    no `shared position sync (resume)` line after the press. With the switch
    on, PDF resume now pulls first (item 22).

### 13

13. **A book read on the phone alone resumes at the phone's place** (issue
    #129; 1.14.2). A fixture EPUB this computer has never opened — a fresh
    import, so `shared.documents.documents` does not count it — and, before
    its tab opens, an item for its Document Id in the file: `stamp.device`
    `iPhone-test`, a later paragraph's locator and its second sentence as
    `anchor.exact`, as in item 5. Open the tab: the log has `document id
    for <lib>/<key>: … bytes read, … ms`, then `document named on open:
    <lib>/<key>`, then `shared position sync (reader-open): N remote, N
    merged, 1 adopted`; `shared.documents.documents` rose by one and
    `shared.documents.adopted` by one. Shift+Space: `shared position sync
    (resume)` before `resumed from the shared position of iPhone-test:
    exact`, and the first spoken segment is that second sentence. On
    1.14.0 the same steps log no `document named` line, `0 adopted` on the
    open, no `resumed from` line, and Read Aloud starts at the book's first
    sentence — the bug.

### 14

14. **An item that arrives while the tab is open is pulled by Shift+Space**
    (issue #129; 1.14.2). A never-read fixture open with nothing held for it
    — the file had no item for it when the tab opened, `shared.documents.items`
    unchanged by the open — then the item of item 13 put into the file and
    no sync in between: Shift+Space logs `shared position sync (resume): …
    1 adopted` before `resumed from the shared position of iPhone-test:
    exact`, and the first spoken segment is the phone's sentence. On 1.14.0
    the key falls through to Zotero's own start with no `(resume)` sync line.

### 15

15. **A phone's item adopted while the document analysis loads stands**
    (issue #138; 1.14.4). The window is the derivation's wait for the
    document analysis at a tab's first open, which is long only when Zotero
    has not built it for the attachment yet. Set up, in this order: a
    fixture EPUB imported fresh and never opened, of a Document Id this
    machine has never held (a fixture an earlier run used keeps its item
    for good); a native row for it at `ts` T1, its `pos` Zotero's whole
    selector with its `type` (spec section 5; without it the derivation
    stops silently), put into `zotero-tts-positions.json` as another
    computer's row and taken by a sync of that file before anything else
    (`position()` shows it stored); only then an item for its Document Id in
    the Positions File at T2 > T1, `stamp.device` `iPhone-test`, a later
    paragraph's locator and its second sentence as `anchor.exact` (as in
    item 5), with no sync between that and the open. Open the fixture's tab
    and wait for both lines: `shared position sync (reader-open): … 1
    adopted` comes **before** `native row at T1 not derived for
    <lib>/<key>; held: iPhone-test at T2`. That order is the proof: the
    adoption landed inside the wait and the check at the write refused. The
    item held is then `iPhone-test` at T2 and nothing of this machine's;
    after the next sync (open and close another tab) the file's item for
    the Document Id is still `iPhone-test` at T2, and `uploaded` is false.
    The other order — `native row at T1 derived for …; held: <machine id>
    at T1` before `… 1 adopted` — means the analysis loaded before the sync
    landed: the end state is the same, but the window was not exercised, so
    the check is repeated with a longer fixture, and it passes only in the
    order above. Measured on beta4 (2026-09-24, an 80-chapter fixture):
    the sync's line at 648 ms, the row's at 690 ms after the open. Before
    1.14.4-beta4 the window's order ended with the row's sentence held at
    T2 + 1 by this machine and uploaded (a unit test, not run live).

### 16

16. **A file a third writer left is written back in the one form** (issue
    #139; 1.14.4). Save the server's `xujialiu-positions.json` as found (or
    note it absent), then put `test/fixtures/xujialiu-positions.v1.carried.json`
    there byte for byte: eight items with Document Ids no device holds — keys
    out of order, keys the spec does not list, missing fields, an empty `id`,
    a text-step locator, an empty `device` — and two with no string `id`.
    Nothing is adopted from it, so this machine's store is untouched
    (`shared.documents.items` the same before and after). Open and close a
    tab: the log has `shared position sync (…): 8 remote, N merged, 0
    adopted, 6 carried, 2 dropped, uploaded`, and `shared.transport` shows
    `dropped` 2, `carried` 6, `uploaded` true. GET the file: its items with
    the fixture's ids, the `""` one first, are in id order byte for byte the
    items of `test/fixtures/xujialiu-positions.v1.carried.canonical.json`
    (the file's other items are this machine's own, which every sync puts
    there). A second sync: `uploaded` false. 1.14.4-beta4 on the same file
    logs `7 remote` and `3 dropped`, leaves the `""` item out and writes
    `"publicationId":null` into the item that lacks it — the bug. The file
    goes back as found (item 10).

### 17

17. **The Sync group's line reports the Positions File's failure** (issue
    #207; 1.16.12). With the switch on and the plugin's own file syncing
    (`transport.lastOutcome` `ok`), put the version-2 file of item 9 in
    place of `xujialiu-positions.json`, then open Settings → OpenReader
    (the pane-open poke). Expected: `shared.transport.lastOutcome`
    `error`, `transport.lastOutcome` `ok`, and
    `#ztts-sync-positions-status` reads `Reading positions sync failed
    <time>: SharedPositionsFileError: The positions file on the server is
    version 2; this build reads up to 1. Update OpenReader on this
    computer.`, `hidden` false, the time that of the Positions File's
    sync. With the pane left open, put the file back as found and, once
    60 s have passed since the failure (the retry window; a trigger inside
    it is skipped and the line stays failed), open and close a tab: the
    line reads `Reading positions synced <time>; …` again within a second,
    with no reload of the pane. On 1.16.12-beta4 the line reads `Reading
    positions synced <time>; nothing new for this computer.` throughout.
    Which transport's listener redraws an open pane first is a race on the
    two replies; the Positions File's own listener is pinned by
    `test/index.test.ts`, not by this item.

### 10

10. **Restoration.** The crafted items and the version-2 file deleted from
    the server, the file left as the run found it (or absent when the run
    created it), the switch as found, the fixture's tab closed, the rows
    the run created erased with the fixture (its Document Id row and item
    stay — nothing removes an item, by design). An item this machine
    adopted or derived for a fixture stays in its store, and the first
    sync after the owner's folder is restored uploads it there (2026-09-24:
    the first beta4 run's crafted `b` item did): the report names every
    fixture Document Id left held.

### 18

**A replacement EPUB keeps its own Position (#296).** In the isolated
folder and disposable library, import generated edition A and pause on a
known sentence. Replace the file under the same attachment with generated
edition B. Reopen the reader, read and pause on a distinct sentence.
Inspect the shared file for both generated Document Ids. A must retain
its original quotation and B must carry its own. Repeat across a plugin
restart. Restore the fixture files and remove the test items.

### Edition changes and offline resume (issues #347, #348)

The main session uses `test/read-aloud/position-session.test.ts` and
`test/read-aloud/position-store.test.ts` for #347. Reopening a replacement
edition without reading and reloading the stored binding must keep the
old desktop row retired. Item 18 records the installed two-edition
check and its distinct saved quotations.

For #348 the session test checks that an unchanged file retains its
locally saved shared Position through identification. The installed
observation is the actual Play action with the WebDAV folder off.
Starting during identification must land on the saved shared sentence.

## Simulate an incoming Position inside Zotero (19, 20 and 22)

Run each item separately from [baseline 0](../baseline.md) in an empty
READY profile. Skip the server setup and server scripts above. Mute,
block external traffic, disable automatic sync and backup and verify
`diagnostics.positionSync().folder` false. Use only a silent fixture
voice with long clips. Snapshot prefs and the four Position tables.

- Keep both files in runner memory. Use the sandbox `fetch` technique
  in `reading-guard/04-sync-restore.js` with **no forwarding**. Give the
  simulation a unique `.invalid` folder, no credentials. Return the
  current text on GET, 404 for absent or legacy names and retain each
  PUT before replying 204. Also supply the synthetic voice and silent
  WAVs in memory. Reject unexpected requests. Only after
  proving interception enable the simulated folder and Position sync
  to trigger adoption. Disable both and settle before every install.
  Check startup and folder off, then reattach the stub in the new
  sandbox before enabling again. No real WebDAV. If isolation fails,
  leave sync suspended and report NOT TESTABLE.
- Use a scratch copy of `test/fixtures/epub-footnotes/build.py` with
  ten distinct one-sentence paragraphs, numbered 0–9. Harvest with
  `38-harvest-positions.js` (`stateKey`, `requests`, sentence index 0).
  For `zotero-openreader-positions.json` use the attachment's `lib`,
  `key`, complete round-tripped FragmentSelector as `pos` and `ts`.
  For `openreader-positions.json` use the actual Document Id, element
  CFI, exact sentence, empty context and a synthetic device. Use the
  version 1 formats in `src/read-aloud/position-file.ts` and
  `src/read-aloud/xujialiu-positions-file.ts`.
- Record the first active Segment after Play with the state hook from
  `selection-start/06-pdf-selection.js` and confirm the first playing
  `diagnostics.engine()` session `currentIndex`. Exclude paused snapshots
  and Prefetch. Use `diagnostics.position()` for the store and its DB
  path. Compare fixture rows with `Zotero.DBConnection` after writes
  drain. Use `diagnostics.positionSync()` for both transports.

### 19 — Update while paused before using a newer Position (#486)

1. Use two identified XPIs that both persist `positions.incoming`
   (schema 5 or later). Pause on Segment 1. Keep the same Document
   voice throughout. Stage Segment 8 in both files with identical
   `ts` and `stamp.at` newer than the pause. Trigger the simulated
   sync. Require one adoption per file, the desktop row at 8 with
   `incoming = 1` and the manager still paused on 1.
2. Upgrade in place with the tab open. Verify the same manager, pause
   and voice, and the same pending row **before** replaying the files.
   Replay unchanged. Expect zero new adoptions. With no selection,
   resume once from the toolbar (the paused path in `17-player-play.js`).
   Count one `jumpTo` and first playing Segment 8.
3. Pause before 9. Expect `incoming = 0`, unchanged timestamp and
   both files still at 8 after the pause sync. No PUT may revert to 1.
   Play again immediately. Expect zero further Jumps. Run the cleanup
   below. Earlier schemas and duplicate readers are covered locally by
   `test/read-aloud/{position-store,position-session}.test.ts`.

### 20 — A late desktop Position belongs to the replaced EPUB (#487)

1. Generate A and B with distinct text and Document Ids but identical
   paragraph paths and lengths. Link a **scratch copy** of A. Open
   without reading. Adopt A's desktop Segment 1 at 100 and shared
   Segment 8 at 200. Check both rows. Suspend the simulation.
2. Close A, replace only that linked file with B and reopen under the
   same key (kit `50-296-replace-and-open.js`). Before Play, prove A's
   full selector for 8 maps to B's 8. Wait for `document named on open`
   and the schema 6 `documents` row with B's ID, `previousDocumentId`
   A and `retiredThrough` 100. Stage B's shared Segment 4 at 150 beside
   A's item. Resume the simulation, holding the desktop GET. Once B's
   shared item is adopted, release A's desktop 8 at 200. Record that
   order. Expect no usable desktop Position (`stored` null).
3. Close and reopen B without reading. Repeat the late reply. Inspect
   both the shared file and `document_positions` before Play and after
   a plugin restart (kit 51/52). Expect A's exact quotation at 8/200
   and B's at 4/150. With no selection press Shift+Space. Expect B's
   Segment 4 first. Pause there. B's timestamp may advance. Both
   quotations must remain intact. Run the cleanup below. Other arrival
   orders are local in
   `test/read-aloud/{document-positions,position-session}.test.ts`.

### Cleanup after either item

Even on failure, suspend the simulation, drain replies and writes,
check both transports idle and restore hooks. Close the Player and tab,
restore any replaced scratch file and erase the fixture ([3.26](playback.md)).
Remove only its keys and generated IDs from `positions`, `deletions`,
`documents` and `document_positions`. Reload with the folder off to
clear in-memory items. Check all four tables and tombstones against
baseline. Use only the keyed SQL in
`shared-anchor-integrity/60-cleanup-teardown.js`, comparing all columns.
Drop simulated files and scratch copies. Restore prefs and flags,
including filename migrations, voices and volume, memory last. Confirm
zero external requests, folder off and [cleanup 7](../cleanup.md).

### 21 — Two open readers of one replaced EPUB (#598)

Run [baseline 0](../baseline.md) on an empty offline READY profile.
Keep WebDAV and all sync and backup switches off throughout. Use only
the [muted loopback voice](voice-catalog.md#retry-across-readers).
Run `python3 test/fixtures/reader-regressions/prepare.py` for fresh
editions. Use the labels from `harvest.json` and the linked copy method
in `_shared/positions-open.js`. Skip the file transports and the close
step in `487-replace.js`.

1. Link a new scratch copy of `position-A.epub`. In its tab, start at
   A1 and pause there. After writes drain, record the attachment key,
   the `documents.documentId` and its `document_positions.anchorExact`.
   Keep A open. Replace **only that scratch copy** with
   `position-B.epub` and open the same attachment with
   `openInWindow: true`.
2. Require two reader handles, the same key and distinct actual texts
   in the views and Segments. Check the `documents` row now names B
   with A as `previousDocumentId`. Use the kit's `38-harvest-positions.js`
   method on each handle. The editions share paragraph paths, so a CFI
   alone cannot identify the text. If Zotero reused a single reader or
   reloaded both on one edition, report NOT TESTABLE for the overlap.
3. Read and pause at B4. Record the desktop Position and the exact B4
   quotation under B's Id. In the older tab explicitly start A8.
   Verify the playing text and match `diagnostics.position().readers`
   by reader index. Expect A's `stored` null and B's still at B4.
   Close A's tab through Zotero and let writes drain. B keeps its
   desktop Position, binding and B4 quotation. A's quotation stays A1.
   Check the actual rows with `_shared/positions-baseline.js`'s table
   reader. Inspect only the assigned disposable database.

Close the window with `reader.close()`. Even on failure restore A's
bytes after both readers close. Adapt `_shared/positions-teardown.js`
to erase only the verified fixture key, both generated Ids and scratch
copy. Discard the generated directory. Verify all four tables and
tombstones against baseline. Restore hooks and preferences and finish
[3.26](playback.md) and
[cleanup 7](../cleanup.md). The completion orders of overlapping file
reads, held captures and same-edition duplicates are local in
`test/read-aloud/position-editions.test.ts`.

### 22 — A PDF Position across the reader compartment (#670)

Use an empty disposable profile with [baseline 0](../baseline.md), a
muted synthetic voice, and the in-memory file simulation above. Keep
all external requests blocked. This checks the installed reader's source
mapping, Position callbacks and Play. The real WebDAV service is outside
the case.

1. Import and open an unmodified copy of `test/fixtures/fixture-a.pdf`.
   After identification, the desktop database has one Document Id,
   `sha256:6c389f205d9c915929973615340896daf50856b1810c958f820fd891c3eecb67`.
   Browsing alone saves no quotation.
2. Start Reading, pause on a mapped sentence and drain both simulated
   files. Expect a native point and a shared `openreader-pdf-v1` item
   with equal timestamps, `pdf:page:P` for the first character's
   zero-based page and the active sentence and its surrounding text.
   Check against the live source and the database. Keep two more
   unique sentences and their indices for incoming Play checks.
3. Simulate a newer phone item with a different sentence, a
   `pdf:1:P:99999` Locator and the fixture Id. Resume while paused.
   Check the first active Segment and playing index. Sample again after
   about half a second. Expect the clock to advance at the same index.
   Pause and verify the shared item is unchanged. Close the Player.
   Repeat with the third sentence and `pdf:sdt:P:99999` through idle
   Shift+Space.
   The phone numbers must never become desktop indices.
4. Close the fixture and restore the hook, files, preferences, user
   flags and tables. With the simulated folder disabled and writes
   drained, reinstall the same XPI to clear in-memory test data.
   Verify the machine name preference after the last diagnostic call.
   Check [3.26](playback.md) and [cleanup 7](../cleanup.md).
   The host tests cover ambiguity, failure,
   selections and unmodified legacy points in `test/index.test.ts` and
   `test/read-aloud/pdf-position.test.ts`.
