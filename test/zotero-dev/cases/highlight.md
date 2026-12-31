[Checklist index](../README.md) · [Scripts](../scripts/highlight/README.md)

## The highlight and its colors

Items 3.5 and 5.5 of the checklist, under their original numbers.

### 3.5

5. **Highlight.** While speaking, `diagnostics.highlight()` → `patched:
   true`, `sentenceSlot: "ours"`, `activeWordTimestamp: "real"` (Azure,
   Kokoro, System on Windows) or the stand-in kind (OpenAI Compatible, System on
   macOS, granularity down to `sentence`), `style` = the pane's six
   prefs — the two colors, their opacities, and the `sentence` and `word`
   switches of issue #114; the log `highlight style
   attached to a PDF view`; a screenshot with the word in the word color
   inside the sentence in the sentence color. Since 1.11.7 every tab is
   attached at its open, before its popup: a PDF tab reads `patched:
   true, awaitingPage: false` a hundred milliseconds after it opens,
   and `patched: false, awaitingPage: true` is one whose pages are not
   rendered yet — it goes `patched: true` with its first page (section
   3c); `patched: false` alone is a tab the plugin never attached to
   (before 1.11.7 it was the normal state of a tab whose popup never
   opened). On a tab whose popup never opened the diagnostic reports
   `granularity: null`, `state: null`, logs
   `highlight: effective granularity null (method function; state
   missing)` — once, or once per call when another open reader's line
   alternates with it (the logger repeats only what changed) — and adds
   nothing to `Zotero.getErrors()`, called twice (issue #39; before the
   fix, one error per call). A fresh tab is one opened after the install
   with no other tab's speed changed since: a speed change is spread to
   every open reader and pushes a state to it — such a tab holds a state
   without ever opening its popup and reports it, `popupOpen: false`.

### 5.5

5. **Colors live.** The pane's color input (`preference=`-bound; set
   `value`, dispatch `input`) → the pref, `diagnostics.highlight().style`,
   the drawn word (at the next draw — a word onset while playing, or
   `view._render()` on a paused session; the *Sentence* switch — issue
   #114's, formerly *sentence under word* — takes effect at the next state
   push, so a paused session keeps its sentence until it resumes — by
   mechanism, 2026-09-05), the pane's preview; *Restore default colors*
   puts the six defaults back, the two switches included (no user value
   left).

### Regression check (issues #319, #340, #341)

Use local PDF geometry fixtures. The [visibility tests](../../read-aloud/invisible-text.test.ts)
cover point rectangles and a visible continuation on the next page. The
[request tests](../../read-aloud/remote-interface.test.ts) count native
requests for invisible text and the [Highlight tests](../../read-aloud/highlight-style.test.ts)
check that it adds no sentence geometry.

### Regression check (issues #327, #392)

In Zotero, inspect the rendered sentence Highlight around a linked EPUB
Footnote marker with and without word timing (#327). For #392, the local
[alignment tests](../../core/align.test.ts) feed four unspaced Khmer, Lao
and Myanmar words to the aligner and check all four timed source ranges.

## EPUB Highlight across linked footnote markers (3.5.1 and 3.5.2)

Run each item from [baseline 0](../baseline.md) in an empty READY
profile, volume zero and WebDAV folder off. Import the synthetic
`compound.epub` supplied with the brief. To recreate the two targets,
use a scratch copy of `test/fixtures/epub-footnotes/build.py` with these
first four paragraphs in `chapter.xhtml` and no preceding heading.

```html
<p>The claim[<a role="doc-noteref" href="#n1">1</a>, <a role="doc-noteref" href="#n2">2</a>] still holds.</p>
<p>The claim[<a role="doc-noteref" href="#n1">1</a>] and point <a role="doc-noteref" href="#n2">2</a> still hold.</p>
<p id="n1" role="doc-footnote">First detail.</p>
<p id="n2" role="doc-footnote">Second detail.</p>
```

Turn both EPUB footnote switches off and Sentence and Word on. Set
sentence green (`#00ff00`, 20%) and word red (`#ff0000`, 50%). Use
only `test/zotero-dev/scripts/replacements/fake-kokoro-server.mjs`
on loopback. Play at 0.5× with OpenAI Compatible (a fixed Model,
`/v1/audio/speech`, no word timings), then Local (Kokoro-FastAPI,
`/dev/captioned_speech`, timed) on the same stub.
No keys, external requests or live voices. Close the Player between
starts. Keep the paragraph visible.

Use the [range probes](../scripts/breaks-and-images/README.md) in
`30-read-paragraphs.js` (`midFraction` 0) and `35-range-dom-probe.js`.
Check the installed Segment and its `sourcePosition`. Sample after
the waiting Highlight clears. Expect `diagnostics.highlight()` to show
the DOM view patched and `activeWordTimestamp` first `stand-in`, then
`real`. Resolve the actual view's `_spotlights` with `toDisplayedRange`
and read `_getSpotlightColor`. Capture the rendered frame in each mode.
A simulated view or a later word cannot establish these results.

### 3.5.1 — Two linked digits inside one pair of brackets (#493)

Play the first paragraph. Expect Segment `The claim still holds.` and
sentence CFI `epubcfi(/6/2!/4/2,/1:0,/5:14)` on Zotero 10.0.11.

- Untimed, `ReadAloudActiveSegment` must show the entire
  `The claim[1, 2] still holds.` in `#00ff0033`.
- Timed, expect only `The` in `#ff000080`. The green
  `ZoteroTTSSentenceTail` must equal the displayed sentence from
  offset 3, including the space, both brackets, comma and both digits.
  Check the first paragraph even though later Segments have the same
  text. Finish with the cleanup below.

### 3.5.2 — A bracketed link followed by a baseline digit (#494)

Play the second paragraph. Expect Segment
`The claim and point 2 still hold.` and sentence CFI
`epubcfi(/6/2!/4/4,/1:0,/5:12)` on Zotero 10.0.11. The linked digit
after `point` must still be in the Segment.

- Untimed, `ReadAloudActiveSegment` must show the entire
  `The claim[1] and point 2 still hold.` in `#00ff0033`.
- Timed, expect only `The` in `#ff000080`. The green
  `ZoteroTTSSentenceTail` must start with the following space, retain
  both `[1]` and `point 2` and end at the period. Joining word and
  tail must reproduce the displayed sentence exactly.

### Cleanup after either paragraph

Close the Player and reader and erase the attachment ([3.26](playback.md)).
Stop the stub. Clear the fixture rows and tombstone as in
`shared-anchor-integrity/60-cleanup-teardown.js`. Restore the switches,
Highlight, Provider, speed, voice and volume prefs and user flags,
memory last. Verify the original row count, no open fixture or residual
Highlight and [cleanup 7](../cleanup.md).
Wrong-text and partial-range controls stay local in
`test/read-aloud/{highlight-style,range-text}.test.ts`. Only a human
can judge the appearance in motion.

## Highlight in a new pane

### 3.5.3 — Open Reading Mode or a split during Reading (#515)

Run [baseline 0](../baseline.md) in an offline READY profile with
WebDAV off, volume zero, Sentence green at 20% and Word red at 50%.
Use only the timed loopback fixture above. At 0.5×, start a long
sentence in `test/fixtures/fixture-c.pdf`. With the Player open,
turn on Reading Mode in Appearance. Separately, start Reading in
`test/fixtures/return-key/return-key.epub` in scrolled flow. Split
during Reading, then close and reopen the split while paused and resume.

For each new DOM view capture the first timed word it displays and
the next one, without reopening the Player. Use the view probes in
`breaks-and-images/30-read-paragraphs.js` on the new surface and the
pane geometry from `player-following/285-01-driver.js`.

- `diagnostics.highlight()` must show the new DOM view patched.
  Resolve the primary, head and tail on that view. Expect one red
  word (`#ff000080`), the rest green (`#00ff0033`) and zero overlap.
  Joining the ranges in order must reproduce the displayed sentence
  exactly once. Compare both EPUB panes at the same timestamp.
- Browse one pane to enter P. As the other follows a later line,
  the reference pane must hold its offset within 1 CSS px. A working
  scroll alone cannot establish the Highlight.

Exit Reading Mode and close the split. Run the
[fixture cleanup](#cleanup-after-either-paragraph), restoring flow,
window geometry and Follow as well.
Waiting and teardown order are local in
`test/read-aloud/{dom-follow,highlight-style}.test.ts`.

### 3.5.4 — The same word on two lines in an EPUB (#575)

Run [baseline 0](../baseline.md) in an empty offline READY profile.
Use the kit's timed loopback Kokoro setup and `hl-frame.js` observations
with WebDAV off, volume zero, Word and Sentence on. Use a scratch copy
of [the EPUB builder](../../fixtures/epub-footnotes/build.py). Put this
paragraph between enough filler paragraphs to scroll in both directions.

```html
<p><em>Start</em> DBAs <em>end.</em><br/> DBAs </p>
```

1. Use scrolled flow, automatic Follow and *Scroll at every line*.
   Keep Start and the first DBAs on one line. Verify the paragraph has
   two direct text nodes with DBAs at offsets 1–5 on different lines.
   Record their rectangles and the actual Segment. If the reader merges
   the nodes or the lines, report NOT TESTABLE for this fixture.
2. When the manager's timestamp covers the first DBAs, require
   `activeWordTimestamp: "real"` on the DOM view in
   `diagnostics.highlight()`. Resolve its `ReadAloudActiveSegment`
   spotlight with `toDisplayedRange`. Its start and end must be in the
   **first** text node at offsets 1 and 5. Record the selector and node
   identity. Matching letters alone cannot distinguish the copies.
3. Trace the view's scroll targets from Start through the next line.
   Compare `diagnostics.autoScroll()` (`mode: "line"`, `placedLine`)
   with the word rectangles in document coordinates. No target may
   move to the later copy during the first DBAs. Follow advances when
   the spoken line changes. The simulated pixel values are not portable.

Restore the scroll probe, flow and Follow settings and run the
[fixture cleanup](#cleanup-after-either-paragraph).
`test/read-aloud/highlight-style.test.ts` covers repeated sentences,
point and cross-node ranges and the different-word control. The live
check requires Zotero's generated selectors and rendered lines.

### 3.5.5 — A word after empty index anchors (#663)

Run [baseline 0](../baseline.md) with an empty disposable profile,
WebDAV off and volume zero. Use the kit's timed local Voice, Word and
Sentence on, in a scrolled EPUB. Build the synthetic input with
`python3 test/fixtures/selection-start/build.py .tmp/highlight.epub`.
Only import this generated attachment. No external speech is needed.

1. Locate the paragraph beginning “In practice writers”. The source
   point for “practice” is in the text step /11, offsets 4–12. Resolve
   the unmodified word selector and record the endpoint node types.
   The case targets a range that starts on the paragraph element.
2. With a timing covering “practice”, check `diagnostics.highlight()`
   for a real word timestamp. Resolve the three active spotlights.
   Expect “In ”, “practice” and the remaining sentence starting with
   “ writers” after leading and trailing whitespace is removed from
   the combined text. Verify the middle range points to the paragraph's
   fifth direct text node at offsets 4–12, with the configured Word
   color. Verify the surrounding ranges have the Sentence color and
   the displayed text has no gap. Capture the frame if available.
3. Restore flow and temporary settings and run the
   [fixture cleanup](#cleanup-after-either-paragraph). Synchronization
   by ear remains a human judgment. Point and cross-node fallbacks are
   covered in [the local tests](../../read-aloud/highlight-style.test.ts).

### 3.5.6 — Keep an EPUB open during a plugin upgrade (#669)

Run [baseline 0](../baseline.md) on a disposable profile with the
previous XPI, WebDAV off and volume zero. Allow only the silent timed
loopback Voice. Use a local copy of the supplied EPUB. Keep its path,
target text and screenshots outside the kit. Choose a sentence that
starts in the first text node and ends after adjacent empty anchors
and emphasis. In the reported case the source ends at /9:47, the view
needs /7:47 and a second conversion to /5:47 loses the sentence.

1. Enable Word and Sentence with distinct colors and use scrolled
   flow with automatic Follow. Play through the target sentence.
   Record the source and displayed end steps, the word and sentence
   coverage counts, and a frame at the chosen word. Expect
   `diagnostics.highlight()` to show a patched view, a real timing
   and both sentence pieces at this interior word. The three ranges
   together must spell the full sentence once. Check the rendered
   colors and that Follow brings the target into view.
2. Close only the Player. Keep the reader, tab and view. Install the
   candidate over the previous XPI, confirm identity and startup,
   and recheck isolation before replay. Require the same ranges and
   colors. On the reported passage all 27 words must retain the
   sentence. At offsets 138–142 the three range lengths are 137, 4
   and 35 after trimming the individual pieces.
3. Repeat the upgrade with the candidate as both versions. Check the
   same tab and view again. Confirm that the outgoing Follow hook
   no longer handles the word. Reopening the tab invalidates the run.
4. Restore the flow, settings and request guards, remove the disposable
   attachment and stop the loopback server. Run [cleanup 7](../cleanup.md).
   Local tests cover wrapper identity, original property descriptors
   and later replacements. Synchronization by ear is outside this check.

## Voice fixture setup (#530)

Run [baseline 0](../baseline.md) in an empty, signed-out, offline READY
profile with WebDAV off and volume zero. Run the kit's gate and baseline
(`issue=515`), then `hl-stage.js` with `mode=pdf` and the
silent loopback stub's `stubPort`. An immediate `af_bella` reply should
give `ok=true`, `local=true` and `bad=0`. Skip import and playback.

Run teardown and idle, stop the stub, reinstall the same XPI, then run
gate, audit and [cleanup 7](../cleanup.md). Expect no readers or attachments,
four empty tables and `different=[]` for preference values and user flags.
Check timeouts, late successes and late rejections only in the
[VM tests](../../voice-fixture-stage.test.ts).
