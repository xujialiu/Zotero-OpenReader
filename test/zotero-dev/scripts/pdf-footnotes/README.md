# PDF footnote controls

| Script | Check | Expected observation | Inputs |
| --- | --- | --- | --- |
| `00-baseline-restore.js` | Snapshot settings, import the PDF, select a local voice | Fixture reader open, Albert selected | `fixturesDir` |
| `05-combo-off.js` | Start with both switches off | Eight source Segments, `pdfFootnotes: null` | Fixture reader |
| `06-combo-markers.js` | Skip markers | First digit omitted, ordinary 1 retained, one changed Segment | Fixture reader |
| `07-combo-notes.js` | Skip note text | Both digits retained, two note Segments omitted | Fixture reader |
| `08-combo-both.js` | Enable both switches | One marker removed, two notes omitted, three pages checked, zero failed | Fixture reader |
| `09-jump-to-note.js` | Reposition to index 3 after the tagged note | “Continue with the main text.” | Fixture reader |
| `10-jump-back.js` | Reposition to index 1 from index 3 | “An ordinary line continues here.” | Fixture reader |
| `11-late-page3.js` | Hold the incoming link while reading index 5 | Audio advances naturally to 6. Returning to 5 lands on 6 | Fixture reader with the eight-Segment collection |
| `12-jump-supersession.js` | Jump twice during an outstanding check | Index 6 wins, all three pages complete successfully | Fixture reader |
| `13-timing.js` | Time Play on the short fixture and page 200 of a longer PDF | Both captured target positions match and the audio clock advances | Fixture reader and `longPdfPath` |
| `14-positive-guard.js` | Exercise both buttons for both PDF settings | Dialog names the paused PDF, Cancel keeps the reading, Close and continue writes the setting | `fixturesDir`, clean disposable instance |
| `15-issue276-ligature-note.js` | Item 6 (#276): use the supplied ligature PDF; compare note speech and counted local synthesis with PDF footnote skipping off/on, plus the ordinary paragraph | PDF.js `fi` glyph count 1; off: `A final note.` speech and one exact-note/`fi` request; on: all 11 non-whitespace units omitted, empty note speech, zero note/`fi` requests; ordinary paragraph remains in the Player and makes one request | `ligaturePdfPath`, `stubBaseURL` |
| `16-issue277-trailing-tail.js` | Item 7 (#277): Next paragraph from the first body sentence, while playing and paused | Both runs land on `Last body sentence.`; source position/index and pause state recorded; no request contains the tagged note; prefs, fixture and position row restored | `trailingPdfPath`, optional `fixtureTitle` |
| `17-issue299-two-digit-note.js` | Issue #299: compare a real two-digit PDF note with footnote skipping off/on | Named `Hfootnote.12` from page 3 targets page 2; skip-on marks the note and sends empty speech, skip-off speaks the complete note | `fixturesDir` |

Run the [case](../../cases/pdf-footnotes.md) through the shared kit
runner. Use the [baseline](../../baseline.md) and
[cleanup](../../cleanup.md). Start with WebDAV off and a muted local
System voice. Supply the repository's `test/fixtures` as `fixturesDir`.
For timing, supply a local PDF with readable text on page 200.
For item 6, use the supplied `.tmp/issue274/ligature.pdf` and the silent local
OpenAI-compatible stub (`test/zotero-dev/scripts/prefetch-cache/fake-openai.mjs`).
Regenerate the fixture after `.tmp` is removed with:
`python3 test/fixtures/pdf-footnotes/make_fixture.py --ligature-output .tmp/issue274/ligature.pdf`.
The fixture is imported and erased in an isolated reader; no paid provider or
native dialog is used.
For item 7, generate a fresh PDF with
`python3 test/fixtures/pdf-footnotes/make_fixture.py --trailing-output .tmp/277-280/trailing.pdf`
and pass its absolute path as `trailingPdfPath`. The focused script mutes the
plugin and selects a listed free System voice before opening the Player.
If Zotero's own first-run Read Aloud dialog appears, select its free Local
voice to unblock the disposable reader; restore `reader.readAloudVoices` after.

The four combinations compare the voice interface's prepared text. The
late-link and Jump checks observe the Engine's actual source index. The
manager keeps all eight source Segments. A successful late-link run has a
positive pending count before release and zero failed pages afterward.
One earlier gate discarded the page when it resolved. A failed check
there concealed the incoming note.

Select the voice separately in each reader. For timing, materialize its
Segments, capture the target, pause and reposition, then time Play with
the audio cache off. For the settings checks, open the registered pane
with `openPreferences('zotero-tts-pane')` and use the returned window.
Before pressing a PDF checkbox, verify that the Player is active and
paused with a populated reading list.

After a run, close the settings window before restoring prefs. Audit the
PDF switches and their user flags, document voice, autoplay, audio cache,
positions, debug store and fixture items. Restore reading memory last.
The guard run's corrected cleanup ordering was verified by a separate
post-restore audit.

The first focused #276 pass incorrectly required all 13 code units, including
the two spaces, to be marked and used `readAloud.` prefixes for the top-level
`cacheAudio` and legacy `memory` snapshot keys. The assertion now checks all
11 non-whitespace offsets, and cleanup restores both keys by their correct
names; the final pass confirmed exact pref restoration.

## Limits

- The first #277 attempts stopped before navigation: this reader publishes source Segments after the Player opens, and the disposable profile showed Zotero's own first-run Read Aloud window once. The final revision waits for all three PDF pages and confirms the tagged Note, destination anchor, source-index mapping, and body preservation before reporting.
- The first-run Zotero Read Aloud dialog may appear on this disposable profile.
The focused run selected its free Local tier (Standard/Premium were disabled),
then restored `reader.readAloudVoices` after the fixture closed.

The final focused #276 run produced one additional
`TypeError: can't access dead object` at 2:21:54 PM while the PDF reader was
navigating; two earlier occurrences were at 1:31:06 and 1:55:56 PM. The error
ring placed each next to `Navigated away from page`, with no plugin-prefixed
line or source file. The cleanup loop was changed to retain the item ID before
closing, then the run was repeated; the final audit still saw the one reader
open/navigation event. The error ring did not identify the caller.

The first #299 driver revisions passed an invalid cross-compartment `cloneInto`
target while collecting PDF text and produced harness errors. The corrected
driver reads the PDF.js text-layer interface in its owning realm; the final
on/off comparison passed. The session error ring still contained dead-object
navigation entries, so those are retained as harness/environment noise rather
than attributed to the PDF skip behavior. The beta5 ring specifically contained
two `TypeError: can't access dead object` entries next to `Navigated away from page`,
with no plugin source or caller; it also contained Zotero unsafe-attribute,
InstallTrigger-deprecation and sandbox warnings.

## Runs

| Run | Build / Zotero | What was verified | Result |
| --- | --- | --- | --- |
| [2026-12-01](https://github.com/xujialiu/Zotero-OpenReader/issues/277#issuecomment-7302388089) | 1.17.5-beta2 / 10.0.9 | Item 7 (#277): source indexes 6→7 resolve to First/Last body sentences; real `Hfootnote.7` anchor resolves page 2→page 1; final page has a tagged Note; 3 pages checked, 2 note Segments omitted, both body Segments unmarked; active/unpaused and paused runs land at position 7; Engine `playing` was true before the jump and false at target capture; no note source reached | PASS; cleanup restored prefs, position rows, fixture and prepared readers |
| 2026-11-30 | 1.17.5-beta / 10.0.9 | Item 6 (#276): one PDF.js `fi` glyph; note spoken text with skipping off; 11 non-whitespace units omitted with skipping on; no note/`fi` request; ordinary paragraph still requested | Behavior PASS; final audit noted one new untagged dead-object error during PDF reader open (see Limits) |
| 2026-12-04 / 1.17.7-beta4 | 1.17.7-beta4 / Zotero 10.0.9 | #299 fixture has 3 pages; page 3's `Hfootnote.12` link resolves to page 2, where label 12 and the note are present. Skip on: 46 marked units / 40 non-whitespace units, 3 pages checked, 0 failed, empty speech, 6,444 audio bytes. Skip off: full note speech, 32,044 audio bytes. | PASS; isolated fixture and preferences restored; loopback-only audio, no paid provider |
| 2026-12-04 / 1.17.7-beta5 | 1.17.7-beta5 / Zotero 10.0.9 | Repeated the real `Hfootnote.12` page 3→2 check. Skip on marked 46 units/40 non-whitespace, checked 3 pages with 0 failed and returned empty speech (6,444 bytes); skip off spoke the complete note (32,044 bytes). | PASS; fixture removed; all 30 prefs/flags restored in final audit; local audio only [#299](https://github.com/xujialiu/Zotero-OpenReader/issues/299#issuecomment-7394018897) |

In Zotero 10.0.9 with 1.17.4-beta4 on November 29, 2026, the late-link
run kept index 5 playing after discovering two notes, advanced to 6,
then skipped 5 on a revisit. A separate run kept the newest Jump
target. The four switch combinations and both positive guard dialogs
passed. Play to observed clock advancement took 316 ms on the short
fixture and 310 ms on page 200 of a generated 220-page control, each
with a prepared document and local System voice. The earlier cold
756-page attempt yielded no valid startup timing.
[Verification report](https://github.com/xujialiu/Zotero-OpenReader/issues/268#issuecomment-7256195217).

In Zotero 10.0.9 with 1.17.5-beta on November 30, 2026, item 6 (#276) passed
using `.tmp/issue274/ligature.pdf` (SHA-256 `5923169b…`). PDF.js returned one
`fi` glyph. With skipping off, the local stub received `A final note.` once
(13 chars, 16,044-byte audio). With skipping on, 11 non-whitespace code units
were marked out of 13 total (the two spaces have no glyph rectangles); speech
was empty, with zero note/`fi` requests. The ordinary paragraph remained
visible and was requested once. The run selected Zotero's free Local voice in
its first-run dialog, then restored `reader.readAloudVoices`; all plugin prefs,
the fixture and positions restored; WebDAV remained off; Zotero minimized.

[1.17.5-beta verification record](https://github.com/xujialiu/Zotero-OpenReader/issues/276#issuecomment-7271021329).
