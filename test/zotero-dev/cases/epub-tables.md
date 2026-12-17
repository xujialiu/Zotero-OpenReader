[Checklist index](../README.md) · [Scripts](../scripts/epub-tables/README.md)

## Skip EPUB tables (issue #308)

Use the [baseline](../baseline.md) and [cleanup](../cleanup.md) on a
disposable instance with WebDAV off and a muted local System voice.
Generate the fixture in scratch with
`python3 test/fixtures/epub-tables/build.py <output.epub>`. Only this
attachment, its voice, Position, playback controls, audio cache setting,
the three EPUB switches, Settings and temporary diagnostics may change.
Restore them and remove the attachment, file and probes. Close the
Player between changes except when testing the guard.

1. **Off.** Check that **Skip EPUB tables (beta)** starts unchecked
   and help warns about passages laid out in tables. With both EPUB
   footnote settings also off, expect 15 Segments. Save source Positions
   for City, Paris, Layout text, Footnote detail and Final cell. Expect
   `diagnostics.segmentPreparation()` to show `state.epubTables` null.
2. **Reading guard.** Change the checkbox with the EPUB paused. Cancel
   leaves the Player paused and the switch off. Close and continue
   closes the Player and enables the setting. Host tests cover scope
   by format, backup and sync.
3. **On.** Expect `state.epubTables.skipped` equal to 7 and eight
   retained Segments. The five cells of the first table, Layout text
   and Final cell are absent. Keep the table reference, title, external
   note, both digits in “Keep 1 then 1 here.”, the footnote, subsequent
   prose and Styled text. Verify automatic advance from “Counts by
   city.” to “Only complete responses were counted.” with its original
   Highlight location. Inspect Engine requests and Prefetch for the
   retained list. Subjective pacing is outside this check.
4. **Start and navigation.** Start inside Paris and expect the external
   note. Jump into Layout text and expect Footnote detail. Check
   sentence and paragraph Skip in both directions across the first
   table, paused and playing. A Jump to Final cell ends reading. Host
   tests cover an all-table document, stale and mixed sources and
   long cells.
5. **With footnotes.** Enable both EPUB footnote switches as well.
   Expect seven retained Segments, seven table omissions, one skipped
   footnote and one marked Segment. Confirm the prepared speech reads
   “Keep 1 then here.” A Jump into Layout text or Footnote detail
   reaches “The comparison continues.”
