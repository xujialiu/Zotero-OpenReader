[Checklist index](../README.md) · [Scripts](../scripts/auto-scroll/README.md)

## 3f. Auto-scroll modes and the reading line (issues #93, #155, #157)

Run baseline section 0 and cleanup section 7. Use one PDF with a real
cross-page or cross-column sentence and one EPUB; record title, viewport,
flow, scale, chosen voice, real word timing, build hash and Zotero version.
Use `diagnostics.autoScroll()` for both formats and
`diagnostics.sentenceInView()` for PDF geometry. This is a focused pass,
not permission to run the entire checklist.

Recorded runs: beta2 failure and routing correction (2026-09-12, 1.12.3-beta2),
beta3 verification (2026-09-12, 1.12.3-beta3),
per-option help verification (2026-09-12, 1.12.3-beta4),
reading line verification (2026-09-29, 1.16.2-beta2, issue #155's
closing comment), Scroll at every line (2026-09-29, 1.16.2-beta4,
issue #157's closing comment).
Reusable scripts: beta2 probes (2026-09-12, 1.12.3-beta2),
beta3 probes (2026-09-12, 1.12.3-beta3),
help probes (2026-09-12, 1.12.3-beta4).
These records distinguish observed behavior from untested cases; their
historical values are not fresh PASS results on another build.

1. **Setting and persistence.** Scrolling offers three radio options,
   in this order: Scroll at every line, Scroll at every sentence and
   Scroll when outside the view. Scroll at every line is the default
   since issue #157 (every sentence before it, named Center each
   sentence, in Highlight, before issue #155): without a user value the
   pref reads `line`. Each option has its own adjacent help icon;
   hovering them displays different explanations for that option.
   Changing the choice updates the preference
   `readAloud.autoScrollMode` to `line`, `sentence` or `outside`, is reflected in
   open readers, and does not change the audio controller or playback
   clock. File backup includes it; restore and sync use the existing
   settings path. Do not upload to the user's WebDAV during this pass;
   backup and sync schema coverage is automated.
2. **Outside mode, PDF and scrolled EPUB.** Place a fitting active
   sentence fully inside each viewport edge, including inside the old
   quarter-screen trigger. State/word updates cause no automatic motion.
   Clip its top or bottom, or a continuation on another PDF page/column:
   the whole extent goes to the reading line (item 10; centered at the
   default 50), clamped to document limits. Record the
   expected target from the whole range and the actual final position.
3. **Sentence mode, PDF and scrolled EPUB.** Natural audio advances to
   at least three distinct fitting sentences: each new sentence produces
   its centered target, including a sentence already visible near an
   edge. Repeated word updates within the same sentence do not produce
   new centering requests. Prove audio advancement, not only word timers.
4. **Manual intent and explicit return.** Trusted wheel or PageDown enters
   M in both formats. In a playing single pane, check temporary manual
   follow in [Player following](player-following.md), item 12. Click A
   for persistent M. Shift+R locates once and keeps the current choice.
   Shift+Enter locates and switches to A. Shift+M toggles A/M. A paused
   Skip in M changes only the spoken position. In A it also locates it.
   Check active playback starts in [item 13](player-following.md). All
   navigation commands keep paused audio paused. Delayed automatic
   scrolling does not enter M.
5. **Oversized sentences.** On entry, locate the first reading-order
   rect, including a column-crossing sentence whose whole box begins
   above its first line. Thereafter follow a real word only when clipped.
   A wordless voice locates the beginning once and does not repeatedly
   drag the view back. Never infer word progress from a whole-segment
   timestamp. Deterministic oversized geometry has unit coverage if a
   suitable real sentence is unavailable; label that live case untested.
6. **Paginated EPUB.** Retain pagination. A wholly visible sentence in
   outside mode does not turn a page; a new sentence outside the spread
   brings in its starting page. A spread-crossing sentence begins at its
   head and follows a real word onto the next page when available, without
   alternating between its head and tail. Section changes mount the next
   section before highlighting. Check both modes and return while paused.
7. **Visibility and lifecycle.** Hidden playback defers movement. On
   return, following views locate the latest sentence; manually disengaged
   views wait for natural progress or an explicit return to A. Split
   panes and separate documents keep independent choices.
   Dispose/reload restores native methods and helper properties without
   errors. Preserve current PDF section 3d ownership/input regressions.
8. **Toggle shortcut.** Trusted Shift+A in PDF and EPUB cycles
   `line` → `sentence` → `outside` → `line` (issue #157), with a
   localized toast naming the new mode ("Auto-scroll: scroll at every
   line" / "自动滚动：每行都滚动" for `line`) and the settings radio
   group following the change. Works
   while playing, paused and before playback; does not alter audio,
   position lock or manual disengagement. Holding the key produces one
   switch. Typing in editable controls is unaffected. The shortcut row
   defaults to Shift+A, accepts a custom chord and supports clearing;
   restore its original binding after checking.
9. **Scrolling section (issue #155).** The pane has a Scrolling section
   (滚动) between Reading and Highlight holding, in this order, Default
   scrolling, Auto-scroll style and Reading line; Highlight holds no
   scrolling row. The reading line row reads `Reading line  at [30] %
   from the top` (`阅读线  距顶部 [30] %` in zh-CN; 30 is the default), its `?` hover shows
   the reading line help, and `diagnostics.l10n()` reports no blank
   element and no `?` without its glyph. Typing 10 into the field sets
   `readAloud.readingLine` to 10, and `diagnostics.autoScroll()` then
   reports `line: 10` for an open PDF and EPUB without a reinstall.
10. **Reading line, PDF and scrolled EPUB (issue #155).** At line 10 in
   Scroll at every sentence, each new fitting sentence's issued target
   (`last.top`) is its top less the covered top, less a tenth of the
   uncovered height minus the sentence's height: `top − covered.top −
   (clientHeight − covered.top − covered.bottom − height) × 0.10`,
   within 1 px, or clamped at the document's start or end. State the
   expected value from `diagnostics.sentenceInView()` (PDF) or the
   range (EPUB) before reading the actual one. The PDF row's `last` is
   rewritten by every word push, so catch the issued decision by fast
   sampling and the `sentence in view:` debug line, not a later read;
   the EPUB follow runs only with the player open. Settled offsets are
   not observable on the test machine (kit Limits). Changing the line to 90
   while a sentence is followed issues one new target for it at once.
   In Scroll when outside the view a line change leaves a visible
   sentence in place, and a clipped one goes to the line. Shift+R
   returns to the line. With the Top bar docked, the line is measured
   in the part below it. Back at 50 the targets equal item 3's centering.
11. **Paginated EPUB and the reading line (issue #155).** In paginated
   flow a change of the line turns no page, and item 6 holds unchanged
   at line 10.
12. **Scroll at every line, PDF and scrolled EPUB (issue #157).** With a
   word-timed voice, the Word switch on and the default line 30, sample
   `last` fast (PDF: `diagnostics.sentenceInView()`, EPUB:
   `diagnostics.autoScroll()`). While the word moves along one line
   nothing is issued and `placedLine` stays. When it moves onto a new
   line, one target is issued, reason `line`: the word's first rect top
   − `covered.top` − (`clientHeight` − `covered.top` − `covered.bottom` −
   the rect's height) × 0.30, within 1 px or clamped; `words: 'word'`
   and `placedLine` equal to that rect. A new line whose clamped target
   equals the current offset issues nothing, yet `placedLine` moves to
   it (near the document's start at line 30). A new sentence starting on
   the line the previous one ended issues nothing at its start (seen on
   the EPUB on beta4; a PDF may offer none); its first push reads
   `words: 'coming'` with nothing issued until its first word. A move
   to the next column or page issues a target for the new line. State
   each expected value before reading the actual one; the EPUB rows
   update only in A (`following: true`).
13. **Without a highlighted word (issue #157).** With the Word switch off
   (Shift+W) the rows read `words: 'sentence'`, and each new sentence
   issues item 3's sentence target once and nothing more; Shift+W back
   on issues the current word's line at once. With a voice without word
   timing (its active timestamp reads `stand-in`), each sentence is
   placed whole once, `words: 'sentence'`.
14. **Return at every line (issue #157).** Shift+R, while a word is
   active, issues its line's target with reason `return` even when that
   line was already placed; A/M and paused audio unchanged.
15. **Paginated EPUB at every line (issue #157).** A word moving within
   the page turns nothing; the word reaching the next page navigates to
   the word's page once (`last.reason: 'page'`). Without a highlighted
   word, item 6's sentence paging holds.

Keep the scripts that worked in `test/zotero-dev/scripts/auto-scroll/` with
prerequisites, expected results and restoration; the run's table is on the
issue. Restore only state touched by the pass:
preferences, voice/speed, flow, zoom, player, position and temporary items.
Preserve the original transport/bookmark snapshot throughout retries.

Human judgment: comfort of per-sentence and per-line movement, smoothness, interruption
while an animation is visibly moving, and whether highlights feel stable.
Synthetic errors, invalid preference values and exact boundary arithmetic
are unit checks; do not relabel them as live results.

### Regression check (issues #384, #407)

In a snapshot with a scrolling article, check placement at the chosen
Reading line. Drag its scrollbar in a split view. The touched pane must stop
following while its sibling continues.

## Split pane geometry (3f.16 and 3f.17)

Run [baseline 0](../baseline.md) separately for each item in an offline
READY profile. Use only the silent timed loopback fixture
`test/zotero-dev/scripts/replacements/fake-kokoro-server.mjs`.
Set volume zero, WebDAV off, Word on, speed 0.5× and Reading line 50%.
Use the physical pane measurements in `player-following/285-01-driver.js`
and this kit's `157-03-pdf-lines.js` and `157-04-epub-lines.js` probes.
Record the Player letter, actual word rectangles and settled pane
offsets alongside `diagnostics.autoScroll()` and, for PDF,
`diagnostics.sentenceInView()`. Require `activeWordTimestamp` `real`
in `diagnostics.highlight()`. An issued target alone cannot prove
movement. Report a missing geometry or clock prerequisite as NOT TESTABLE.

### 3f.16 — A smaller pane clips the current line (#516)

In `test/fixtures/fixture-c.pdf` and scrolled
`test/fixtures/return-key/return-key.epub`, choose **Scroll at every
line**, a Top bar and a stacked split. Browse the lower pane to leave
the Player in P. Follow an interior line with several timed
words. Shrink the upper pane until that same line falls below its
usable bottom. Record the clipped frame and both usable edges.

After reflow, while still on that line, expect the entire timed word
between the bar and the bottom. At an unclamped target the line center
should be within 1 CSS px of the usable midpoint. The next visible word
on the line needs no further movement. The Player stays in P. Once
resized, the reference pane must hold its passage within 1 CSS px.
A new line or sentence before correction does not exercise this item.

### 3f.17 — Reveal a timed word at the horizontal edge (#518)

Zoom `test/fixtures/fixture-a.pdf` in a narrow side-by-side split. Use
a single-line sentence wider than the following pane, fully visible
vertically. Start at the Reading line with a reference in the other
pane (P). Repeat for **Scroll at every sentence** and **Scroll when
outside the view**. Choose words narrower than the viewport.

1. While the timed word fits, expect zero horizontal drift. When the
   timed word moves out of view to the right, measure its overhang
   before movement. Expect `scrollLeft` to increase by that overhang
   within 1 CSS px, with no extra margin. For example, a word ending
   at 1020 in document coordinates needs `scrollLeft` 620 in a 400 px
   pane. The vertical offset and both reference offsets stay within
   1 CSS px of their original values.
2. Pause and browse horizontally past the word in the reading pane.
   With the word now clipped on the left, press Shift+R there in M.
   Expect `scrollLeft` to decrease by just the left overhang (±1 CSS px)
   and the word fully visible. Keep the vertical Reading line, M and pause.
   Keep the reference pane fixed. Exact edge arithmetic, clamping and
   the absence of word timings stay local in
   `test/read-aloud/{sentence-in-view,auto-scroll}.test.ts`.

### After either geometry check

Restore zoom, split, flow, layout and window size. Finish
[3.26](playback.md), remove fixture rows and tombstones, stop the stub
and restore Follow, Highlight, voice, speed and volume prefs with user
flags, memory last. Confirm no fixture readers or rows, folder off and
[cleanup 7](../cleanup.md). Smoothness is a human judgment.

## Voice fixture setup (#530)

Run [baseline 0](../baseline.md) in an empty, signed-out, offline READY
profile with WebDAV off and volume zero. Run the kit's gate and baseline
(`issue=516`), then `_shared/flw-stage.js` with `mode=pdf` and the
silent loopback stub's `stubPort`. An immediate `af_bella` reply should
give `ok=true`, `local=true` and `bad=0`. Skip import and playback.

Run teardown and idle, stop the stub, reinstall the same XPI, then run
gate, audit and [cleanup 7](../cleanup.md). Expect no readers or attachments,
four empty tables and `different=[]` for preference values and user flags.
Check timeouts, late successes and late rejections only in the
[VM tests](../../voice-fixture-stage.test.ts).
