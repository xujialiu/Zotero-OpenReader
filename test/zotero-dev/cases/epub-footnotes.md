[Checklist index](../README.md) · [Scripts](../scripts/epub-footnotes/README.md)

## EPUB footnote markers and note text (issue #267)

Run the [baseline](../baseline.md) and [cleanup](../cleanup.md) in a
disposable Zotero. Use the local System voice, muted, with WebDAV off.
Import `test/fixtures/epub-footnotes/epub-footnotes.epub`. The case may
change the two EPUB settings, the fixture voice, a fixture Replacement,
and the fixture reading position. Restore them and remove the fixture.

1. Check the installed build and both Reading checkboxes. Both labels end
   in `(beta)` and both defaults are off. Record the language. The fixture
   has nine native Segments, with duplicated digits in the first and
   fourth. Normal reading preserves both digits in each.
2. With an EPUB Player reading or paused, change each checkbox through
   the settings pane. Cancel must preserve both the setting and the
   Player. Close and continue must close the named EPUB Player before
   writing the setting. An open PDF alone should allow the change without
   a dialog. Use a fixture PDF if needed.
3. Reopen the EPUB after each setting change. With only markers on, all
   nine Segments remain. Speech reads `Keep 1 then here.` and
   `Keep 2 then here.`. With only footnotes on, six Segments remain and
   both digits are spoken in those sentences. With both on, expect six
   Segments and marker-free speech. Capture the local voice's request
   text or distinguish a prepared speech diagnostic from actual delivery.
   In every combination keep the ordinary exponent and broken reference.
   The default bracket setting may remove the brackets around the ordinary
   7, while keeping the number.
4. With note text skipping on, start at the first note. Reading starts at
   `Continue with the main text.`. Jump into the final endnote section
   with the Player open. Reading ends without replaying the preceding
   paragraph. Note text is absent from the manager's list and Prefetch.
   Record the list and the mechanism in `diagnostics.segmentPreparation()`.
5. With marker skipping on, add a fixture-only regex Replacement matching
   `(?<=then )1` with Read as `translator note`. Expect
   `Keep 1 then translator note here.`. Check the document range of
   `here` after the marker. Native voices and the mapping of actual word
   timestamps can be exercised with a stub in host tests. Use only the
   local System voice in this run. Subjective pacing is a human judgment.
6. **Number with a letter suffix (#282).** Generate a second fixture with
   `python3 test/fixtures/epub-reading-edges/build.py /tmp/reading-edges.epub`.
   In its first paragraph the plain link labeled `1a` points to the note
   `Detail.`. Check all four switch combinations. Only the marker switch
   changes `Keep 1 then 1a here.` to `Keep 1 then here.`. Only the note
   switch removes `Detail.` from the published list. Always retain
   `Keep 1a in the main text.`, whose link leads to an ordinary paragraph.
   Restore both switches and remove the fixture.

### Regression check (issue #375)

The local [EPUB Footnote tests](../../read-aloud/epub-footnotes.test.ts)
put a mixed-case stylesheet link before a marked Footnote and check that
skipping the note preserves the ordinary paragraph after it.
