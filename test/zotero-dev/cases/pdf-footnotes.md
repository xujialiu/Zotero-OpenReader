[Checklist index](../README.md) · [Scripts](../scripts/pdf-footnotes/README.md)

## PDF footnote markers and note text (issue #268)

Use the [baseline](../baseline.md) and [cleanup](../cleanup.md) on a
disposable Zotero with WebDAV off and a muted local System voice. Import
`test/fixtures/pdf-footnotes/pdf-footnotes.pdf`. Restore the two switches,
fixture voice, position, Replacements, volume and diagnostics after the
run. Remove files and items imported for the case.

1. Verify both Reading labels end in `(beta)` and both defaults are off.
   With a paused PDF Player, exercise Cancel and Close and continue.
   Only an affected PDF Player should require the prompt. Check backup
   and sync inclusion in the host tests.
2. Start at page 1 under each switch combination. The native source says
   “First claim1 follows the regular number 1.” Only the first digit
   disappears from prepared speech when markers are on. The tagged
   “1 Supporting note at the bottom.” is spoken with footnote skipping
   off and skipped with it on. Capture
   prepared text or actual local requests and identify which was observed.
   After discovery, the Engine diagnostic's `session.pdfFootnotes` is
   null with both switches off, and reports three checked pages with
   either switch on. With note skipping on there are two omitted Segments.
3. Start or Jump to a confirmed note and check the next spoken sentence,
   Highlight and source index. In the fixture the page 1 note precedes
   “Continue with the main text.” Going backward from that passage should
   land on “An ordinary line continues here.” The manager keeps the
   complete source list. Confirm omitted notes create no Prefetch or
   playback requests after identification.
4. Start directly at the foot of page 2 with note skipping on. The only
   footnote link to that block comes from page 3. To make arrival order
   deterministic, the kit may delay page 3's annotation Promise on this
   fixture and release it after the page 2 sentence starts. Restore the
   original method afterward. Observe that the currently spoken sentence
   finishes and a later Jump to it skips ahead. Jumping during an
   outstanding check must leave the last requested target in effect.
5. Measure Play to first local audio on a short file and from the middle
   of a long PDF. Record the page, enabled switches, cache state, and
   lookup versus first-audio time separately where observable. Unit tests
   can control a two-page Segment, selection limits, Handoff and
   per-index audio invalidation. A static lookup time gives no first-audio
   timing. The listening quality of a particular voice is a human check.

6. **A tagged note contains a ligature (#276).** Generate a disposable
   fixture with `python3 test/fixtures/pdf-footnotes/make_fixture.py
   --ligature-output <path>` (one command). With note skipping off,
   its first-page note reads “A final note.” With skipping on, confirm
   the whole note is omitted and leaves no “fi” speech request. The
   ordinary paragraph immediately above stays available.

7. **Next paragraph at the last readable paragraph (#277).** Generate the
   fixture with `make_fixture.py --trailing-output <path>`. The final
   page ends with “First body sentence. Last body sentence.” and a tagged
   note. With note skipping enabled, start at the first body sentence.
   Next paragraph lands on “Last body sentence.” Repeat while paused
   and compare the source index and paused state. Neither run reads the
   note. Use only the fixture and erase it after the check.
8. **Named link to the first of two digits (#299).** Generate the PDF
   with `make_fixture.py --two-digit-output <path>`. Inspect the page 3
   link and the raised label `12` on page 2. After both pages have been
   inspected, enable note skipping and verify that the complete
   “Supporting information for the later claim.” note is omitted.
   With skipping off the note remains readable. The host regression
   also checks a destination beyond the label. Restore both switches
   and remove the fixture.

9. **Two relative Skips during page inspection (#300).** Use a muted
   three-page PDF with one ordinary sentence per page. Enable Skip PDF
   footnote markers and pause at the first sentence. Delay page 2's
   annotation lookup as in item 4. Press Next sentence twice, 100 ms
   apart, and then release page 2. Expect the third sentence selected
   with the Player paused. Repeat with immediate page inspection and
   expect the same position. Restore the page method, switches, fixture
   Position and voice before removing the fixture.

### Regression check (issues #376, #378)

The local [PDF Footnote tests](../../read-aloud/pdf-footnotes.test.ts)
check a uniquely linked superscript letter and a Replacement across a
long Segment split. They check that only the confirmed marker and note
text are omitted and that the Replacement cannot reintroduce the note.
