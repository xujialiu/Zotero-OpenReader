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

Run the [case](../../cases/pdf-footnotes.md) through the shared kit
runner. Use the [baseline](../../baseline.md) and
[cleanup](../../cleanup.md). Start with WebDAV off and a muted local
System voice. Supply the repository's `test/fixtures` as `fixturesDir`.
For timing, supply a local PDF with readable text on page 200.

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

## Runs

In Zotero 10.0.9 with 1.17.4-beta4 on November 29, 2026, the late-link
run kept index 5 playing after discovering two notes, advanced to 6,
then skipped 5 on a revisit. A separate run kept the newest Jump
target. The four switch combinations and both positive guard dialogs
passed. Play to observed clock advancement took 316 ms on the short
fixture and 310 ms on page 200 of a generated 220-page control, each
with a prepared document and local System voice. The earlier cold
756-page attempt yielded no valid startup timing.
[Verification report](https://github.com/xujialiu/Zotero-OpenReader/issues/268#issuecomment-7256195217).
