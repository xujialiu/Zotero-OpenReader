[Checklist index](../README.md) · [Scripts](../scripts/pdf-tables/README.md)

## Skip PDF tables (issue #307)

Use the [baseline](../baseline.md) and [cleanup](../cleanup.md). Generate
a disposable PDF with `python3 test/fixtures/pdf-tables/make_fixture.py
<output.pdf>`. Use a muted System voice with WebDAV off. Only the fixture,
its voice, Position, playback controls, audio cache preference, PDF skip
settings, settings window and temporary diagnostics may change. Restore
them and remove the fixture, file and probes. Close the Player between
settings changes except when checking the guard.

1. **Off.** Confirm **Skip PDF tables (beta)** starts unchecked and
   shows the recognition limit in its help. Leave both PDF footnote
   switches off. The fixture has three table blocks. Capture their
   original Positions for later checks. The first table (697 characters)
   should split into shorter Segments. Check the reading list and
   `diagnostics.segmentPreparation()` for `state.pdfTables` null.
2. **Reading guard.** While the PDF is paused, changing the checkbox
   should offer to close the affected Player. Cancel leaves it paused
   with the setting off. Close and continue closes it and sets the
   preference. PDF-only scope, sync and backup also have host tests.
3. **On.** Expect `state.pdfTables.skipped` equal to 3 and seven retained
   Segments in the manager. The opening reference, both captions, the
   latency note, the next paragraph, the tagged note and the final
   sentence remain. Verify automatic advance from the first caption to
   “Table 2 continued” on page 2 with the original Highlight location.
   Inspect local requests including Prefetch for the absence of table
   headers and data. No table should reach the Engine for time estimates
   or Handoff. No subjective audio check is required.
4. **Start and navigation.** Start inside the first table and expect
   “Table 2 continued”. Jump into the second and expect “Note: Latency
   is measured in milliseconds.” Check backward and forward sentence
   and paragraph Skip across a table, including while paused. A Jump
   into the last table ends reading without replaying the last sentence.
   The host tests cover an all-table document, selection limits, unknown
   or mixed spans, Handoff requests and other formats.
5. **With PDF footnotes.** Enable **Skip PDF footnotes (beta)** too.
   Expect the same seven published Segments. Once the page checks finish,
   the Engine diagnostic should report one omitted note. A Jump into
   “1 Supporting information” should reach “The last comparison follows.”
   Check the table count remains three.
