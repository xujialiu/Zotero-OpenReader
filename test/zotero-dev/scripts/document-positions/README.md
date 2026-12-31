[Checklist index](../../README.md) · [Case](../../cases/document-positions.md) · [Runner](../_shared/README.md)

# The Positions File shared with OpenReader — the kit

| Script | What it checks | What it expects (measured) | Params | Last |
| --- | --- | --- | --- | --- |
| Shared positions-gate, 670-base, shared positions-silence, 670-open, shared positions-controls, 670-capture, 670-resume twice | 22 / #670 in order, .js steps, fresh empty offline READY, no server or stub port | Fixture A ID, 17 Segments, native point and shared quote at 0, paused 6 then idle 13, unchanged phone items | issue 670 | 2026-12-31 1.18.5-beta 79ea0dbe Zotero 11.0.1 PASS. 2026-12-31 1.18.5-beta2 9e61c376 Zotero 10.0.12 repeat PASS. Paused Play stayed on 6 from 0 to 0.528 s over 529 ms. Idle Shift+Space stayed on 13 from suspended at 0 to running at 0.491 s over 513 ms. Same day beta2 Zotero 11.0.1 PASS. Paused 6 stayed playing at 6 from 0 to 0.517 s over 515 ms. Idle 13 stayed playing at 13 from 0.016 to 0.528 s over 512 ms. Both phone items unchanged through pause. |
| Shared positions-teardown, 670-audit, runner reset | 22 cleanup even on failure. If authorized, reinstall and repeat gate before audit. | Four empty tables, named prefs and flags restored including four host settings, no requests outside simulation | issue 670 | 2026-12-31 Zotero 11 beta PASS after second audit, 10 beta2 initially needed manual machineId restoration. Zotero 10 repeat and 11 beta2 PASS with identical reinstall before reset and automatic machineId restoration after diagnostics. All 35 prefs and flags exact, zero cached items or tombstones. |
| `overlap.js` (11 uses `link11.js`, shared `window11.js`, `overlap11.js`, shared `close-window11.js`), shared stop, `linked-close.js` | 21 after shared offline setup issue 598, fresh prepare.py directory only | A1 and B4 survive A8 and close, original linked bytes restored, copy gone, four tables empty. Reinstall and audit. | inputs, finish true | 2026-12-29 beta4 Zotero 10.0.11 PASS after waiving mapper, beta5 Zotero 11.0 PASS with separate main windows, beta6 Zotero 10.0.11 PASS (A8 and close preserved B4), results in [#598](https://github.com/xujialiu/Zotero-OpenReader/issues/598#issuecomment-8174332801) |
| `01-import-and-open.js` | The run's EPUB imported and opened, polled to `_readAloudManager` | ready in 1,900 ms; leaves `state.fixture` | `fixturePath`, `fixtureTitle` | 2026-12-03 |
| `02-document-id.js` | The id the plugin named the fixture with, and its log line | `document id for 1/<key>: 3898 bytes read, 2 ms`; `documents.items` 1 | `expectedDocumentId` | beta5 |
| `03-read-two-sentences.js` | Items 3/18's local-System capture: trusted Shift+Space, two segments, pause | `consumed` 1; B quote and pause captured; manager is **not** an Xray; volume 0 | `state.fixture` | 2026-12-03 |
| `04-pause-sync.js` | Item 7's two lines exist and both transports read `pause` | `position sync (pause)` + `shared position sync (pause)`, both `uploaded` | — | beta5 |
| `05-server-file.js` | Item 3's file: canonical, one item, every field | 365 bytes; `locator` `epubcfi(/6/2!/4/2/4)`; `stamp.device` = `settingsUpload().machine` | `expectedDocumentId` | beta5 |
| `06-blocks.js` | The fixture's leaf blocks, through `waiveXrays(sdt.mapper)` | 15 blocks, `/6/2!/4/2/2` … `/6/6!/4/2/10` | `state.fixture` | beta5 |
| `07-craft-phone-item.js` | A phone's item written into the file: a real block's path and a sentence from its own text | `putStatus` 204; `sentence` picks the block's *n*th sentence, `exact` overrides it | `craft {blockIndex, sentence\|exact, device, atDelta}` | beta3 |
| `08-pdf-tab.js` | The run's PDF imported and opened — a tab event, and item 12's id-less attachment | ready in 1,577 ms; leaves `state.pdf` | `pdfPath`, `pdfTitle` | beta5 |
| `09-tab-poke.js` | One close and one open, then a sync | `syncs` +1 per event; the shared log line for each | `state.pdf` | beta4-r2 |
| `10-craft-carried-item.js` | Item 4's unusable item: `format` `pdf`, a fresh id, written **unsorted** | `putStatus` 204 | `carriedId` | beta5 |
| `11-file-state.js` | The file whole: canonical text, id order, every item's fields | `canonical` true, `sortedById` true | `expectedDocumentId`, `carriedId` | beta5 |
| `12-close-popup.js` | The session closed so Shift+Space takes the idle branch (`read-aloud-shortcuts.ts:340`), and the quiet period waited out | `active` false | `state.fixture` | beta3 |
| `13-resume-shift-space.js` | Items 5, 6, 13 and 14: the resume, its lines in order, the toast, the segment | `shared position sync (resume)` **before** `resumed from the shared position of …` | `state.crafted` | beta-phone |
| `14-version-2.js` | Item 9: `version: 2` put in place, the file stashed first | `putStatus` 204, 2,450 bytes stashed; file byte-identical afterwards; its own stats read `skipped` (see Limits) | writes `state.positionsBefore` | beta6 |
| `15-restore-file.js` | The stashed file put back | `readBack` true, 2,450 bytes | `restoreText` (optional) | beta6 |
| `16-single-poke.js` | One sync, outside the 60 s failure window, read only once the flight has let go; `expectFileText` re-reads the file afterwards | `lastOutcome` belongs to that sync (`error`, 62,758 ms); `fileUnchanged` true | `waitMs`, `expectFileText` | beta5 |
| `17-player-play.js` | Item 11: the play press through `toggleReadAloudPaused` — the funnel the player button, Space and the plugin all reach (notes 2026-09-21 18:12) | one resume line, one resumed line, ends `paused: false` (unless the craft target is the book's last block — see Limits) | `secondPressMs` | beta3 |
| `18-immediate-play.js` | Item 12: the switch off, or a PDF with it on; `target` chooses the document independently of `mode` | `unpausedMs` 1; no resume line; switch restored in the `finally` | `mode` `sync-off`\|`pdf`, `target` `pdf`\|`fixture` | beta3 |
| `19-pause-timing.js` | Item 7: the ten quiet seconds, and two pauses inside them | pair at 10,900 ms; two pauses 3 s apart → **one** pair at 10,546 ms | `state.fixture` | beta5 |
| `20-final-position.js` | The place the desktop leaves for the phone | the paused sentence and the item that carries it | `expectedDocumentId` | beta6-phone |
| `21-cleanup.js` | Item 10 when the run crafted items: window waited out, tabs closed, PDF erased, **then** the crafted items deleted | nothing may sync after the edit, or a download carries them back | `keepIds`, `windowWaitMs` | beta5 |
| `22-item8-targets.js` | Item 8's starting point: the open EPUB readers, the file's items, and each row's `ts` from the plugin's own positions file (a GET) | 5 items / 2,450 bytes at the end of the beta6 run; `fileMatchesRow` true | — | beta6 |
| `23-item8-candidates.js` | The EPUB rows that have **no** item yet — the documents whose tab, opened, must derive one | 13 EPUB rows, 3 with items, 10 candidates, smallest first | — | beta6 |
| `24-item8-derive.js` | Item 8 live: each tab opened, `documents.items` polled, the log and console read for a derive error, the tab closed again | `rose` 1 per document, `derivedMs` 0 (ready in 792–1,932 ms); `errorLines` and `newConsoleErrors` empty | `derive` (itemIDs) | beta6 |
| `25-item8-file.js` | Item 8's second half: each derived item against its row — `stamp.at` = `ts`, locator = the row's CFI truncated to its block, `anchor.exact` length against the CFI's offsets | `stampEqualsRowTs` true, `locatorIsRowBlock` true, 172 chars for a `:76,:248` span | `derive` | beta6 |
| `26-volume.js` | Mute before the first playback and the byte-identical restore after | 100 / no user value → 0 → 100 / no user value | `volume` `mute`\|`restore` | beta6-phone |
| `27-cleanup-beta6.js` | Item 10 when the run crafted nothing: PDF tab closed, attachment erased, file re-read and left alone | `own.dropped` 1 (the erased PDF's row), shared `uploaded` false, 5 items | `expectIds`, `fixtureDocumentId` | beta6 |
| `28-file-snapshot.js` | The file read-only: bytes, SHA-256, a line per item; `before` keeps the text and the other device's item in `state.crafted`, `after` diffs every item against it | 4,495 bytes / `561c891b…` → 4,504 / `e09f0604…`; one item changed, ten byte-identical, none gone | `snapshot` `before`\|`after`, `expectedDocumentId` | beta5 |
| `29-open-item.js` | A document the library already held, opened by item id — a cross-product fixture is found, not imported; the `reader-open` poke waited out on `running` false and a risen `lastAt` | ready in 701 ms, session idle; `shared position sync (reader-open): 5 remote, 5 merged, 1 adopted`, `uploaded` false | `openItemID`, `openKey` | beta6-phone |
| `30-close-fixture-tab.js` | The end of a run that imported nothing: the tab closed, **nothing erased**, the file read once more | `reader-close` sync `uploaded` false — the file stays as the pause left it | `expectedDocumentId` | beta4-r2 |
| `31-craft-known-block.js` | Item 13's precondition: a phone's item for a KNOWN block path/text, no open reader needed (naming happens on open, issue #129) | `putStatus` 204; `sentences[sentence]` matches the live block text 07 reads once the tab later opens | `craft {documentId, path, blockText, sentence\|exact, device, atDelta}` | beta4-r2 |
| `32-import-only.js` | Import an EPUB **without** opening it — item 13's fixture must exist before its item is crafted, and be named only by its first open | `documentsAfterImport` unchanged from before the import | `fixturePath`, `fixtureTitle`, `stateKey` | beta-phone |
| `33-open-and-capture.js` | Items 13 and 14's open: `document id for … bytes read, … ms` → (if new) `document named on open: …` → `shared position sync (reader-open): … adopted` — imports first when `state[stateKey]` is absent | order `idIndex < namedIndex < syncIndex`; item 14 `after.items` unchanged, item 13 `after.items`/`.adopted` both +1 | `stateKey`, `fixturePath`, `fixtureTitle` | beta-phone |
| `34-cleanup-two-fixtures.js` | Item 10 for a run with **two** fresh EPUB fixtures plus a PDF: closes/erases `state.fixture14`/`state.fixture13`/`state.pdf`, then deletes only `params.removeIds` from the file — a deny-list, not `21-cleanup.js`'s allow-list, safe against the owner's own devices changing the file mid-run | `finalCanonical` true; `removed` exactly the two crafted ids; every other item (including any item 8 derived) untouched | `removeIds` | beta3 |
| `35-read-on-then-pause.js` | Item 13/14 continued: after a resume, un-pauses through the play funnel (`pullBeforePlay`, item 11) and reads on `minExtraSegments` more segments before pausing again, then waits out the ten quiet seconds | 2 segments in 2,823 ms (ran into the third paragraph); both pause syncs at 10,994 ms, `uploaded` true on each | `minExtraSegments`, `maxWaitMs` | beta-phone |
| `36-sync-settings-switch.js` | `webdav.syncSettings` off for the run, on again after — mirrors `26-volume.js` | `off`: `true`/user-value → `false`; `restore`: snapshot `true`/user-value read back exactly, `now` `true` | `syncSettings` `off`\|`restore` | beta-phone |
| `38-harvest-positions.js` | Item 15/8's own fixtures: real block/sentence positions off an **open** reader's SDT, and a fine sentence-range source position via `mapper.sdtToSourcePosition` (round-trip verified against `sourceToSDTPosition`), kept **whole** (`type`/`conformsTo`/`value`) — a bare block-level CFI does **not** resolve (a live probe returned `null` for one) | e.g. b-long's block 700 `/6/156!/4/16`, `pos.value` `epubcfi(/6/156!/4/16/1,:102,:203)`; `roundTripMatches` true | `stateKey`, `requests[{label,blockIndex,sentenceIndex}]` | beta4-r2 |
| `39-craft-native-row.js` | A hand-written row in `zotero-tts-positions.json` (never `xujialiu-positions.json` — that is 07/31's file), as another computer's pre-upgrade row | `putStatus` 204; entry `{lib,key,pos:<whole object from 38>,ts}` — `pos.type` present, or `deriveSharedFromNative` never logs (Limits) | `craft{ts,positionsLabel,attachmentStateKey}` (or `pos`/`lib`/`key` direct), `stateKey` | beta4-r2 |
| `40-open-and-race.js` | Items 15/8's tested open: `deriveSharedFromNative`'s own log line against the shared sync's, timed by the debug store's own `(+NNN)` deltas summed from a logged marker (Zotero's clock, not a poll's) | item 15 (`b-long`): `sync-before-row` at 648/690 ms, held stays the phone's; item 8 (`c`): `row-before-sync` at 389/422 ms, `stamp.at` the row's `ts` exactly | `stateKey`, `expectedRowTs`, `waitMs` | beta4-r2 |
| `41-cleanup-item15-item8.js` | Item 10 for 15/8: closes/erases every `stateKeys` fixture, deny-lists `removeIds` off the shared file, confirms the native file self-healed (the erase's own tombstone) without rewriting it | `nativeRemainingForErased` `[]`; shared file holds the pre-existing items plus any legitimate item 8 derivation, deny-listed ids gone; native back to 85 | `stateKeys`, `removeIds`, `deleteSharedFileIfEmpty`, `deleteNativeFileIfEmpty` | beta4-r2 |
| `42-check-shared-item.js` | Read-only: one Document Id's item off the shared file plus both transports' stats, for item 15/8's end-state check after a poke sync | item 15's item byte-identical to what was crafted, `uploaded` false; item 8's `stamp.at`/`device`/`anchor.exact` match the row | `documentId` | beta4-r2 |
| `43-put-file-from-path.js` | Item 16: any local file's bytes PUT as the Positions File, unchanged — no stash, no poke, so a third writer's file can be staged on its own | `putStatus` 204, `readBackIdentical` true | `sourcePath` | beta5 |
| `44-verify-shared-file.js` | Item 16: the file read-only — compact/canonical/sorted as a whole, each named id's top/anchor/stamp keys and bytes against a canonical fixture, the rest counted (never quoted) as this machine's own | `noNewline`/`canonicalWhole`/`sortedById` true; every fixture id `byteIdenticalToCanonical` true | `fixtureIds`, `canonicalPath`, `saveAs`, `compareToStateKey` (all but `fixtureIds` optional) | beta5 |
| `45-cleanup-item16.js` | Item 10 for a run that swapped the whole file: PDF tab closed/erased, then the file restored verbatim — or, if another writer's items differ from the stash, only `fixtureIds` deny-listed off the current file instead | `restoredVerbatim` true (or `restoredByDenyList` with `driftDetail`); `finalMatchesOriginal`/`finalSha256` prove it | `fixtureIds` | beta5 |
| `46-item17-failure-line.js` | Item 17's failure half (#207): the current shared file stashed, the version-2 file PUT in its place, Settings → OpenReader opened (the pane-open poke), the line read after the shared sync fails | `shared.transport` `error` with `SharedPositionsFileError: The positions file on the server is version 2; …`; `transport.lastOutcome` `ok` (trigger `pane-open`); the line `Reading positions sync failed <time>: <error>`, `hidden` false, `<time>` = `toLocaleTimeString(shared.lastAt)`; leaves the window open, the line marked `__zttsProbe` | `state.fixture` (a tab poke target) | beta5 |
| `47-item17-restore-line.js` | Item 17's recovery half: the file back as it stood, the 60 s window waited out, a tab open+close, the open pane's line read again | recovered in 414 ms: `Reading positions synced <time>; …` (the `last` variant — `lastAdoption` survives), `hidden` false, the line's `__zttsProbe` intact (no reload); both transports `ok`; the window closed | `state.fixture`, `state.sharedFileRunState` (set by 46) | beta5 |
| `47-296-restore-window.js`, `47b-296-record-attachment-path.js`, `48-296-enable-sync-and-baseline.js` | #296 setup: restore for reader initialization, retain the imported attachment path, snapshot the empty native/shared stores and enable only position sync | native rows 0; shared documents/items 0; folder true; other sync/backup switches false | `fixturePath`, `fixtureTitle` | 2026-12-03 |
| `49-296-pause-sync-and-assert.js` | #296: pause a real local-System read and verify the edition's item/quote in the isolated Positions File | A then B IDs differ; B keeps its own quote; A's exact quote remains after replacement and reinstall; pause sync `ok`, uploaded true | `edition`, `expectedDocumentId`, `otherDocumentId`, `requireBoth` | 2026-12-03 |
| `50-296-replace-and-open.js`, `51-296-close-before-reinstall.js`, `52-296-open-current-after-restart.js` | #296: replace bytes under the same attachment key, close, reinstall beta3 in place, and reopen with the readiness poll | same item/key/storage path; edition B opens within 703 ms after replacement and 700 ms after reinstall | `fixtureBPath` | 2026-12-03 |
| `_shared/positions-gate.js`, `_shared/positions-baseline.js` | 19/20 and reading-positions 5.3.1, on each fresh baseline | Startup all ok, installed XPI and bundle match the brief, folder off, empty tables and tabs, signed out, muted | `issue` as 486, 487 or 431 | 2026-12-27 |
| `_shared/positions-silence.js`, `_shared/positions-open.js` | Bind the current sandbox and open only the fixture | No unexpected requests, one scoped Compatible voice listed, idle manager, matching Document voice | `inputs` directory, PDF also needs `stubPort` | 2026-12-27 |
| `38-harvest-positions.js`, `_shared/positions-controls.js` | Read the ten actual EPUB selectors, prepare the Manager and state callbacks | Each round trip true, no selection | `stateKey: "fixture"`, `requests` for A0–A9 or B0–B9, matching block indices, sentence 0 | 2026-12-27 |
| `486-pause.js`, `positions-files.js` | 19 on schema 5, pause at 1 and adopt 8 from both files | One adoption each, incoming 1, equal newer times, same manager still paused at 1, switches off | Runner state | 2026-12-27 |
| `486-pending.js`, `_shared/positions-silence.js`, `486-resume.js` | After upgrade and gate, check before replay, rebind, replay unchanged and Play twice with a pause | Same manager and voice, zero adoptions, first active and playing 8, Jumps 1 then 0, incoming 0, unchanged files and times | Runner state | 2026-12-27 |
| `positions-files.js`, `487-replace.js`, `_shared/positions-open.js`, `38-harvest-positions.js`, `487-late.js` | 20 on schema 6, adopt A1/100 and A8/200 without playback, replace the linked copy, harvest B, hold desktop GET until B4/150 persists | Same key, new ID, cutoff 100, A8 maps to B8, stored null, both quotations intact | `inputs`, B requests | 2026-12-27 |
| `_shared/positions-close.js`, `_shared/positions-open.js`, `487-late.js`, `_shared/positions-close.js` | Repeat the late reply after an idle reopen, then close for reinstall | No new adoption, stored null, both quotations intact, transport idle | `reinstall` false then true | 2026-12-27 |
| `_shared/positions-silence.js`, `_shared/positions-open.js`, `487-play.js` | After reinstall and gate, verify both stores then press Shift+Space | A8/200 and B4/150 persist, B4 plays first, both quotations survive pause | `inputs` | 2026-12-27 |
| `_shared/positions-teardown.js`, reinstall, `_shared/positions-gate.js`, `_shared/positions-audit.js` | Close, restore linked bytes, erase only the fixture and keyed rows, reload and compare | Idle, four tables exact, all named prefs and flags restored, no hooks, errors from the plugin or remote calls, minimized | Runner state | 2026-12-27 |

## Before you start
- For 19–20 use empty offline READY with outbound traffic blocked.
  Simulate both files and 15-second silent WAVs in memory. Only script
  38 carries over. Run `python3 test/fixtures/reader-regressions/prepare.py`
  from the root. Pass the
  [output](../../../fixtures/reader-regressions/README.md)
  directory as `inputs` and 486 or 487 as `issue`. Use harvest.json A
  before controls and B after replacement.
- Use only `node scripts/test-zotero.mjs call <session> <tool> [argsfile]`.
  Keep one runner state per item. Pass filenames with kit `_shared` for
  prefixed steps and `document-positions` otherwise. Check inner results.
  Stop on failure and always tear down. Read errors and reset after audit.
- Ping and list first. Keep folder and sync off. Install in place with
  the full READY profile, list, immediately run gate and check both
  hashes. Rebind before simulation. Keep A open and paused across the
  upgrade for 19. Skip pause for 20.
- For 1–18 disable settings sync before muting at the test destination.
  #296 used isolated loopback after HTTP 401. See settings-sync for the
  unintended Standard sample.
- Earlier fixtures: `.tmp/zotero-dev/document-positions/make-fixture.ts` (gitignored — recreated each
  run) builds a real EPUB off `test/core/document-id/zip-fixture.ts`'s `zip()`: chapters, each an
  `<h1>` and several `<p>`s directly in `<body>`, every sentence naming its own position.
  `node make-fixture.js <variant> <outPath>` (the installed `esbuild`, no `tsx`) prints the
  Document Id. Presets: `b`/`b-long` (item 15 — `b-long`, 80 chapters, is what actually outlasted
  the sync in beta4-r2) and `c` (item 8 — small, opened once to prime its analysis first). Items
  13/14 need their own small, distinct-content presets back (issue #129). A block's real
  path/text always comes off an **open** reader, never guessed (Limits). The PDF is
  `test/fixtures/fixture-b.pdf`. **Never a user document for a crafted item**, never playback on
  one. Item 8's derive with a *standing* fixture is the one exception: read-only, never crafting
  or playing on it.
- State it touches: `xujialiu-positions.json` for every item before 15; 15 and 8 also hand-write a
  row into `zotero-tts-positions.json` (`39-craft-native-row.js`), removed again by erasing the
  fixture (its own tombstone), never rewritten by hand — `webdav.syncPositions` (item 12, restored
  in-script), `readAloud.volume` (item 3+), `webdav.syncSettings` (off for the run), `Debug.setStore(true)`.
- Cleanup: `21-cleanup.js` (one fixture), `34-cleanup-two-fixtures.js` (two, items 13/14),
  `41-cleanup-item15-item8.js` (any number, by `stateKeys` — 15/8 used it for B, C, the PDF),
  `27-cleanup-beta6.js`, or `30-close-fixture-tab.js` (nothing imported), then the prefs — volume
  before settings sync and memory last — `Debug.setStore(false)`, window minimized, `ZoteroTTSRun.api.reset()`.
  The focused multi-case run's final state/file cleanup is in
  [settings-backup/99-final-restore-all-targeted.js](../settings-backup/99-final-restore-all-targeted.js).

## Limits
- The OS blocked three native catalog GETs from `defaultVoice()`.
  After cleanup, the beta8 rerun used the signed-out reader's
  scoped voice and a moving clock. Two idle catalog waits expired.
- #486 needed an Xray observer correction and explicit false restore.
  #487 stopped before mutation. Minimize and repeat the baseline.
- Disable `webdav.syncSettings` before muting. Despite auto-upload being
  off, reader close pushed the restored volume with a new stamp in beta6.
- Startup reattaches readers and can derive items before inspection.
  Use `23-item8-candidates.js` to find a document without an item.
- Keep the entire native `pos` in 38/39. Without `type: 'FragmentSelector'`
  the mapper returns null and derivation exits silently (2026-09-24).
- **A held shared item never expires locally**: once this machine adopts an item for a Document
  Id, `zotero-tts.sqlite` keeps it forever, and the next reader-open/close of ANY attachment with
  that content re-uploads it to whatever `webdav.url` is current — the owner's real folder, if the
  switch back happened first (found live 2026-09-24, a stale `b`-fixture phone item in the owner's
  real file, outside the test-folder scope — reported, not this run's doing). Use a fixture whose
  Document Id this machine has never held.
- A second chrome DB connection hangs and stays open. Use
  `diagnostics.position()` with a timeout. After install a database
  lock delayed even that call for a minute.
- Resume waits for both pulls in either order. Only shared sync must
  precede `resumed from the shared position of …`.
- Within 60 s of failure, pokes overwrite `lastOutcome` with `skipped`.
  Resume still forces a flush. Script 14 sees skipped. For the error
  use `16-single-poke.js` after the wait with `running` false.
- Item 12 needs PDF for switch-off. Press again during the pull
  (106 ms worked, 616 ms missed) or the second press pauses playback.
- **Item 11's craft target must not be the book's last block**: `/6/6!/4/2/10` reads to the end
  of the fixture within `17-player-play.js`'s own window, and the manager pauses itself there —
  indistinguishable from a "second toggle" bug in `after.paused`. `unpausedMs` and the segment at
  that timestamp are the real evidence; pick an earlier block for a clean `after.paused: false`.
- The #296 reads advanced and paused on segment text with `system::osx/com.apple.voice.compact.en-GB.Daniel`, volume 0. The Engine's audio-context diagnostic returned `null`; this verifies captured positions/quotes, not audible quality.

## Runs

| Date | Build | Items | Result |
| --- | --- | --- | --- |
| Prior runs, 2026-09–2026-10 | 1.13.2-beta5 through 1.16.12-beta5, Zotero 10.0.3–11.0-beta.1 | Items 1–17 | Historical coverage retained in the scripts and git history; items 8, 15–17 were subsequently verified on their fixes as recorded in earlier run reports. |
| 2026-12-03 | 1.17.7-beta3, Zotero 10.0.9, macOS | Item 18 / #296 | PASS before and after an in-place reinstall. Same attachment itemID 1/key `ZZGARH7L`; A ID `sha256:d09f62f5…0f5a`, B ID `sha256:79715dcb…f438`. A's quote stayed under A; B's later quotes were stored under B, including after reinstall. Installed XPI `ab6432…`, bundle `6c9a5b2b…`; local System Daniel, volume 0. The isolated server was emptied and native rows returned to 0. Two shared items and five tombstones remain locally by design until main disposes the session. [#296](https://github.com/xujialiu/Zotero-OpenReader/issues/296#issuecomment-7371173526) |
| 2026-12-27 | 1.17.10-beta8 → beta9, Zotero 10.0.11 | 19 / [#486](https://github.com/xujialiu/Zotero-OpenReader/issues/486#issuecomment-8110444937) and 20 / [#487](https://github.com/xujialiu/Zotero-OpenReader/issues/487#issuecomment-8110445280) | PASS. Both final audits showed zero external attempts. No real WebDAV. |
