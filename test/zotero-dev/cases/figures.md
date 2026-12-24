[Checklist index](../case-index.md)

## Skip PDF and EPUB figures (issue #410)

Run the [baseline](../baseline.md) on the assigned disposable instance.
Generate both fixtures in scratch with
`python3 test/fixtures/figures/build_pdf.py <chart.pdf>` and
`python3 test/fixtures/figures/build_epub.py <book.epub>`. Use a
controlled, silent loopback Provider such as the existing
[WAV fixture](../scripts/prefetch-cache/fake-openai.mjs). Confirm its
address and selected fixture voice before Play. Disable other Providers
and bypass audio caching for the request checks. Keep WebDAV off. Record
the installed bundle hash, switch values and user-value flags, document
voices, Positions and affected cache settings before changing them.
Scope changes to those fixtures, their readers and the temporary
Provider. Record selected source Positions with skipping off.

1. **Switches and guard.** Confirm both figure checkboxes start off.
   Pause the PDF, change its figure switch, then cancel. Expect the
   paused Player and value to survive. Close and continue should close
   the affected PDF Player and enable the switch. Repeat for the EPUB.
   Check the other format's switch each time.
2. **PDF.** With figure, table and footnote switches off, expect nine
   sentence Segments. With only PDF figures on, expect five and
   `diagnostics.segmentPreparation()` to report
   `state.figures = {skipped: 4, mixed: 0}` for the PDF. The surrounding
   Figure 2A reference and both scan paragraphs survive. Start by
   selecting the caption. Resume from a saved Position inside it and
   Jump into the note during a reading. Each should reach “The second
   measurement confirmed the original result.” Inspect the drawn
   Highlight against that sentence's saved PDF rectangle on page one.
   Check automatic advance and sentence/paragraph Skip in both
   directions across the chart.
3. **EPUB.** With default sentence granularity expect 23 Segments with
   figures off. With only EPUB figures on expect 12, with 12 whole
   omissions and one mixed Segment (`mixed: 1`). The inline Play word,
   shared description, code listing, Paris and Cities remain audible.
   Start inside “Growth by age.” and expect “Press Play to begin.”
   Jump inside “Panel X” in the mixed sentence and expect “after.”.
   Compare the actual Highlight text and both endpoints with the source
   of “after.”. Going back by sentence from “print(42)” reaches
   “Before”. Automatic advance from “Before” reaches “after.” without
   a configured pause. A Jump into the final photograph ends Reading.
   Where the alt has no character CFI, use its saved native block
   Position. Record which Position and entry point the run exercised.
4. **Requests and composition.** Compare the published texts with the
   off baseline. If the silent fixture records synthetic input, compare
   its actual request texts as well. The host Engine tests assert both
   voices' complete request texts through Handoff and Prefetch. Turn on
   Skip EPUB tables too. The Paris cell disappears while Cities and the
   code listing remain. Check the other format's list independently.

The [host tests](../../read-aloud/figure-reading.test.ts) cover empty
bounded ranges, source round-trip failure and Estimated remaining
reading time. The [ownership tests](../../read-aloud/figures.test.ts)
include Chinese labels, ambiguous and shared evidence. Judge actual
Gecko ranges in the installed reader. Voice quality is outside this
silent run. Complete [cleanup](../cleanup.md), including playback item
3.26, removal of fixture attachments and Positions, restoration of the
captured preference values and flags, and shutdown of the loopback
fixture.
