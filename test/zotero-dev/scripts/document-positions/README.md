[Checklist index](../../README.md) · [Case](../../cases/document-positions.md) · [Runner](../_shared/README.md)

# The Positions File shared with OpenReader — the kit

Items 1–16 and 18 of [document-positions](../../cases/document-positions.md), against the isolated
test destination, never the owner's. Direct server reads use credentials held only in Zotero state.
For the focused #296 pass the dedicated config had no auth fields and returned HTTP 401; the
case-specific loopback DAV fixture was used after isolation was confirmed. **Last** is the run
in the table at the foot that executed the script.

| Script | What it checks | What it expects (measured) | Params | Last |
| --- | --- | --- | --- | --- |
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

## Before you start

- Build and bridge: `zotero_ping`, `zotero_plugin_install`, `zotero_plugin_list` → the branch's
  `X.Y.Z-betaN`, then `diagnostics.startup()`. Prove the build from the **installed bundle**, not
  the version string: `AddonManager.getAddonByID(...).getResourceURI('content/zotero-tts.js')`,
  `fetch` it (a `jar:file://…` URI reads fine from chrome), grep for the change under test.
- For #296, the isolated opener read the dedicated test URL with the folder and all switches off;
  it matched the config but returned 401 because the file contained no test auth fields. The
  run then used the settings-backup kit's in-memory `127.0.0.1` DAV fixture and its disposable
  credentials. It never used the owner's WebDAV; read sessions used only a local System voice.
  The one unintended Standard sample is documented in the settings-sync kit's limits.
- **Turn `webdav.syncSettings` off for the run** and restore it last; see the Limits.
- A run forbidden to touch the switches restores the volume **before** the last tab close
  instead, so a settings sync of the close carries the owner's own value, not the test 0.
- Fixtures: `.tmp/zotero-dev/document-positions/make-fixture.ts` (gitignored — recreated each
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
  first, settings sync last — `Debug.setStore(false)`, window minimized, `ZoteroTTSRun.api.reset()`.
  The focused multi-case run's final state/file cleanup is in
  [settings-backup/99-final-restore-all-targeted.js](../settings-backup/99-final-restore-all-targeted.js).

## Limits

- **`autoUploadSettings: false` does not keep a test pref off the server**: the *shared*
  settings sync is gated by `webdav.syncSettings` alone, and with it on the next reader-close
  logged `settings sync (reader-close): 60 remote, 0 applied, 1 pushed, uploaded` — the beta6
  run's already-restored volume reached the server re-stamped (`by macos`). Switch
  `webdav.syncSettings` off before muting.
- **The derive also runs at plugin start**, not only on a tab open: an in-place install
  re-attaches every open reader, so a named document may already have its item before the
  first diagnostic reads it. Watch the rise on one with none — `23-item8-candidates.js` lists them.
- **A native row's `pos` must carry `type`**: Zotero's `EPUBPositionMapper.sourceToSDTPosition`
  returns null for a position whose `type` isn't `'FragmentSelector'` (reader.js 62506-62509), so
  `deriveSharedFromNative` exits silently — no `derived`/`not derived` line at all. `38`/`39` keep
  `pos` whole (`{type, conformsTo, value}`) for exactly this reason (Runs, 2026-09-24).
- **A held shared item never expires locally**: once this machine adopts an item for a Document
  Id, `zotero-tts.sqlite` keeps it forever, and the next reader-open/close of ANY attachment with
  that content re-uploads it to whatever `webdav.url` is current — the owner's real folder, if the
  switch back happened first (found live 2026-09-24, a stale `b`-fixture phone item in the owner's
  real file, outside the test-folder scope — reported, not this run's doing). Use a fixture whose
  Document Id this machine has never held.
- **Two bridge calls hang with nothing in the error console**: a second
  `Zotero.DBConnection('zotero-tts')` opened from chrome never returns (also leaves the
  connection open — use `diagnostics.position()` instead); that call itself can hang right after
  an in-place install, while Zotero logs `database table is locked` for its own DB — it answered
  a minute later. Race the second one against a timeout.
- **The two resume pulls finish in either order**: `pullBeforeResume` awaits both transports,
  so `position sync (resume)`/`shared position sync (resume)` appear either way round (shared
  first on beta5, native first on beta6-phone) — only `shared position sync (resume)` **before**
  `resumed from the shared position of …` is a contract.
- **The 60 s failure window**: after an errored sync every poke inside `SHARED_SYNC_RETRY_MS`
  is `skipped` (overwrites `lastOutcome`), though a `flush` (the resume pull) is forced and
  still runs. `14-version-2.js` (closes *and* reopens a tab) reads `skipped`, the erroring run's
  own numbers surviving it; the `error` reading needs `16-single-poke.js` after the wait, `running`
  false first.
- **Item 12's switch-off half belongs on the PDF** (`target: 'pdf'`, `pullBeforePlay` tests the
  switch before it looks for a Document Id). **A second play press has to land early**: the pull
  can finish inside 600 ms, and a press on a session already playing is an ordinary pause
  (106 ms held it; 616 ms measured nothing).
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
