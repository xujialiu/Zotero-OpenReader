[Checklist index](../README.md) · [Scripts](../scripts/pdf-tables/README.md)

## Skip PDF tables and their labels (issues #307 and #409)

Use the [baseline](../baseline.md) and [cleanup](../cleanup.md). Generate
the two-page PDF with `python3 test/fixtures/pdf-tables/make_fixture.py
--detached-header <output.pdf>`. Use mock or existing audio, volume zero,
paid Providers disabled and WebDAV off. Only the disposable fixture, its
voice, Position, playback controls, audio cache preference, PDF skip
settings, settings window and temporary diagnostics may change. Restore
them and remove the fixture, file and probes.

1. **Off.** Confirm the unchecked PDF switch's help mentions identifiable
   headings or notes. Leave both PDF footnote switches off. Save Positions
   for the opening reference, first title, first table, continuation,
   detached heading, second table, latency note, next paragraph, tagged
   footnote, final sentence and final table. The long table subdivides.
   Inspect `diagnostics.segmentPreparation()` for `state.pdfTables` null.
2. **Reading guard.** If exercising the existing guard, Cancel keeps the
   paused Player and the old value. Close and continue enables the switch.
   This behavior was verified in #307. Close the Player between later
   setting changes.
3. **On.** Expect seven omissions from 11 native Segments, and four
   retained passages. Observe the reader advance from the opening
   reference to “The next paragraph discusses” on page 2. Match the
   retained source Position and Highlight to the off baseline. The fake
   Provider test in `test/read-aloud/pdf-tables.test.ts` captures request
   text across Prefetch and Handoff. Subjective audio is outside the case.
4. **Start and navigation.** Starting at the first title, or jumping into
   the continuation, detached heading or latency note, reaches the next
   paragraph at retained index 1. Check sentence and paragraph Skip
   between retained indices 0 and 1. A Jump to the final table ends the
   reading. The bounded-selection and mixed-source cases run locally.
5. **With PDF footnotes.** With the PDF footnote switch off, the tagged
   supporting-information note remains at index 2. With it on, the same
   four Segments are published and the Engine should omit one footnote
   after both pages are checked. A Jump into that note reaches “The last
   comparison follows” at index 3. The table count remains seven.

The default fixture without `--detached-header` still reproduces #307.
It places the repeated heading inside the second table. On #409 it has
six omissions from ten native Segments and the same four retained
passages. The kit's #307 run records the previous boundary.

The Chinese source fixtures are covered offline. Generate them with
`--chinese` and optionally `--detached-header`. The opening reference
starts with “表2显示”. Both variants retain it and the same three
following passages as the English fixture. The Chinese numbered title
splits into two Segments. The variants omit seven of 11 and eight of
12 respectively. Use the English detached fixture for the live items
above to reuse the prepared voice and the recorded source Positions.
