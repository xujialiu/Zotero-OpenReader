# EPUB footnote controls

| Script | Check | Expected observation | Inputs |
| --- | --- | --- | --- |
| `01-import.js` | Import the EPUB and open its reader | A fixture item with an EPUB reader and manager | `fixturesDir` |
| `02-labels.js` | Open the Reading settings | Two independent labels ending in `(beta)`, both unchecked by default | Fixture reader |
| `03-baseline-segments.js` | Open the Player with both switches off, capture the native Segments, then close it | Nine Segments. The first says “Keep 1 then 1 here.” | Fixture reader |
| `04-start-in-note.js` | Start at the first footnote with note text skipping on | Six Segments. The first active text is “Continue with the main text.” | Collection from 03 |
| `05-jump-to-final-note.js` | Capture a native Position with notes included, then jump to it in the filtered list | The final note closes the Player. Its popup and active flags are both false. | Fixture reader |
| `06-markers-only.js` | Inspect the list and ask the local voice for the opening Segments | Nine Segments. Speech starts “Keep 1 then here.” | Fixture reader |
| `07-notes-only.js` | Enable only body skipping | Six Segments. Speech starts “Keep 1 then 1 here.” | Fixture reader |
| `08-both.js` | Enable both switches | Six Segments. Speech starts “Keep 1 then here.” | Fixture reader |
| `09-replacement.js` | Prepare the first sentence with the fixture Replacement described below | “Keep 1 then translator note here.” | Fixture reader and Replacement |
| `10-word-source.js` | Resolve characters 14 through 17 in the first original Segment | The displayed source range spells exactly “here”. | Open fixture Player |
| `ef-guard-choices.js` | Not executed as written; the successful note-row check reused the tested guard probes with the row id `ztts-skip-epub-footnotes` | Cancel keeps the pref and the paused player; Close and continue closes the player and writes `true` | `rowIds` |
| `11-guard-cancel.js` | Cancel a change with the EPUB Player paused | Both values retain their previous state and the Player stays paused and open | `guardRow`, fixture reader |
| `12-guard-close.js` | Choose Close and continue on the same row | The named checkbox changes, its Player closes and the settings stay open | `guardRow`, fixture reader |

Run this [case](../../cases/epub-footnotes.md) through the shared kit
runner in a disposable instance. Use the [baseline](../../baseline.md)
and [cleanup](../../cleanup.md). The scripts share
`Zotero.ZoteroTTSRun.state.fixtureItemID`.

- Restore the Zotero window and choose an available local System voice.
  Keep WebDAV off, the Player muted, and the two switches initially off.
  Snapshot touched settings and their user flags, including the two
  switches, voice preferences and the native reader voice memory.
- Start 03 with a closed Player. Run 04 immediately after 03 so the
  unfiltered collection still names the middle note. Script 05 captures
  the terminal Position afresh because closing a Player can discard its
  collection.
- Before 09, use the fixture Player's Replacements dialog to add a
  document-only regex row for `(?<=then )1` read as `translator note`.
  Open the Player again before 10. The local System voice provides a
  sentence-wide timestamp. Script 10 checks a word's source coordinates.
- For 11 and 12, start with both switches off and the EPUB Player paused.
  Set `guardRow` to `ztts-skip-epub-footnote-markers`, then repeat with
  `ztts-skip-epub-footnotes`. Restore the off state and reopen and pause
  the Player before the second pair. The probes use English button labels.
- After the case, close the fixture Player, remove its test Replacement
  and erase the fixture. Restore preferences and user flags and confirm
  the fixture's position and document settings are gone. Release the
  disposable instance for disposal.

## Runs

On 2026-11-29, the installed Zotero 10.0.9 and OpenReader 1.17.4-beta2
returned the expected Segment lists, prepared speech and document ranges.
The ordinary exponent and the missing link's digit survived. The muted
run measured the speech text returned with the audio and the Engine's
playing state. Listening quality is a human judgment.

Direct calls verified Cancel and Close and continue for both checkbox
IDs. On Cancel, the setting stayed false with no user value and the
Player stayed paused. On confirmation, that setting became true and the
Player closed. An open PDF alone allowed the EPUB setting to change. [Issue verification](https://github.com/xujialiu/Zotero-OpenReader/issues/267#issuecomment-7251815471)
