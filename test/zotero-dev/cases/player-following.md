# Player follow in single and split views (issues #117, #153, #285, #664, #697)

[Checklist index](../README.md) · [Scripts](../scripts/player-following/README.md)

Run baseline section 0 and cleanup section 7 under the required test WebDAV
isolation. Use disposable PDF and EPUB fixtures, muted output, all three scroll
styles and scrolled/paginated EPUB. Preserve original preferences and their
user-value flags, voice memory, owner readers and positions. Never start
or resume an owner document.

The sandbox sources are `diagnostics.pluginPlayer().readers[].state.followMode`
and `diagnostics.autoScroll()`. The visible A/M text, tooltip, aria-label and
aria-pressed must agree with automatic/following after the normal 250 ms
Player poll. Record fixture identity, audio state and actual viewport/page
position. Native position-lock fields are intentionally false while the
plugin owns following; they are not the A/M oracle. The retired
`autoScrollEnabled` and `keepFollowingWhileVisible` preferences are not
oracles either and must not control the new behavior.

## 1. Manual browsing and recovery

- With the new default on, open a fixture and start reading: A. Pause
  without navigating: still A and no page movement.
- Use trusted wheel or PageDown input: M immediately, whether the current
  sentence is visible, clipped or outside. While playing in a single pane
  expect temporary manual follow (item 12). Starting the gesture in A
  while paused gives persistent M. Focus, style changes and scrolling back
  leave either M in place. Starting playback uses item 13.
- Normal playback in A still follows according to the chosen scroll style.
  Automatic scroll notifications, ordinary clicks and zoom do not enter M.
  Retain whole-sentence and real-word geometry coverage from auto-scroll.

## 2. Explicit manual mode and isolation

- Click A: M. Natural advances, pause and layout/focus changes leave M.
  Any outstanding one-time return is canceled by fresh manual input.
- Select M in one disposable document; another document retains its own
  state. Each pane in a split document has its own choice (section 8).
- Stop and switch tabs. Retain the choice in each open pane until the
  next playback check. Close the document itself and reopen it:
  use the current default, without a saved per-document A/M override.

## 3. Explicit recovery and one-time positioning

From both clicked M and gesture-induced M, verify playing and paused:

- Click M, press Shift+M, or press Shift+Enter: locate the current sentence
  and display A. Shift+M from A instead enters M and stops following.
- Shift+R: locate the current sentence once and keep the same kind of M.
  Only temporary manual follow can resume on a later natural advance.
  From A, Shift+R locates once and retains A.
- Previous/next sentence and paragraph in M change the Segment. Keep the
  viewport still until speech starts at a visible destination. In A,
  locate the new sentence and keep A.
- All positioning/toggle/skip actions keep paused audio paused. Resume
  through the actual Player and Shift+Space follows item 13.
  Paginated EPUB locates the sentence's page, subject to document
  boundaries and oversized-sentence limits.

## 4. Cleanup and evidence limits

Close fixture readers before erasing attachments. Restore exact prefs/user
flags, voice memory, volume, sync switches, local positions/bookmarks and
original tab under isolation before restoring owner destinations. Confirm
no pending writes, fixture records or new relevant console errors. Do not
restore an owner Player by starting it.

Separate trusted key/button execution from injected state progression and
positioned viewports. Observe real audio advancing for continuous-follow
checks; report suspended output as a limitation, not a pass. Smoothness and
comfort remain human judgments. Old kit PASS rows are historical evidence,
not verification of #153. Retain the scripts actually run in this case's kit.

## 5. Default choice and settings

- The default radio group selects Auto-scroll on a fresh install. Choose
  Manual-scroll, open new
  PDF/EPUB tabs and check M before playback. Existing tabs
  keep their choices. Choose Auto-scroll again: only later opened tabs
  start in A. Closing/reopening a document uses the new default.
- Default on/off and the scroll-style controls are independent. Their help
  explains scope. The old keep-following checkbox is absent. Neither
  default changes nor settings sync may change existing tab intent.
- Settings backup/restore and shared-settings round-trips include
  `readAloud.defaultAutoScroll`. Tab A/M is absent from serialized settings.
  Schema round-trips are unit-covered; verify the actual radio-group binding
  and live tab isolation, reporting live sync separately if not exercised.

## 6. Shortcut settings and labels

- The existing return binding defaults to Shift+Enter and is labeled
  Go to reading position and switch to auto-scroll. Existing custom return
  bindings keep that action. The full label wraps without clipping.
- Go to reading position defaults to Shift+R; Switch A/M to Shift+M. All
  three support recording, clearing, restoring defaults and settings backup.
- Shift+A still changes Scroll at every sentence / Scroll when outside the view,
  with its existing toast, without changing A/M. Held follow keys act only
  once and typing in editable fields is untouched.
- Return keys fall through without an open reading session. Switch A/M
  works while the Player is open, including while paused. Verify real key
  routing, not only direct calls to the underlying actions.

## 7. Web snapshots and Reading Mode (issue #188)

Since #188 the plugin's DOM follower owns following in every DOM view: EPUB,
web snapshots and Reading Mode. Use the snapshot of
`test/fixtures/return-key/` imported as a real snapshot (the import and
`Zotero.SDT.ensure` steps are in [limitations](../limitations.md)) and a
disposable PDF fixture with Reading Mode switched on from the reader's
Appearance popup. The oracle is `diagnostics.autoScroll()`: the reader's row
reads `kind: "snapshot"` (or `"reading-mode"` while Reading Mode is on),
`patched: true`, and `following` equal to the Player's A/M; the page's
`scrollY` is read beside it. Default scrolling = Manual-scroll for the M
rows, Auto-scroll for the A rows (snapshot and restore the pref).

1. **Attached.** Open the snapshot and its Player: the row is `kind:
   "snapshot"`, `patched: true`. Switch Reading Mode on in the PDF fixture
   after its Player is open, then start or resume reading: within one
   sentence the row is `kind: "reading-mode"`, `patched: true`, with no
   reopen of the Player.
2. **Shift+R in M.** Read the snapshot in M, scroll away by wheel, press
   trusted Shift+R: the page returns to the spoken sentence once; over the
   next three sentences `scrollY` does not move, the Player and
   `following` stay M. (Before #188 the page followed every later
   sentence.)
3. **Stop and play, pause and resume.** In M, restart at an offscreen
   sentence and verify M. Pause, locate once and resume. Expect A at speech
   onset, using the configured scroll style.
4. **A manual scroll shows as M.** In A, scroll by wheel: the Player turns
   M at once and `following: false`.
5. **A follows by the scroll style.** In A, each scroll style places the
   sentence at the reading line as on a scrolled EPUB (`last.reason` in the
   row), and the docked Top bar does not cover it.
6. Steps 2-4 again in Reading Mode on the PDF fixture. The hidden PDF view
   under it is not checked. A synthesized wheel is not delivered into the
   Reading Mode document through the bridge; PageDown enters M there
   (`reason: "keyboard"`).
7. **Cleanup.** Close the fixture readers, restore Default scrolling, delete
   the imported snapshot; no new `can't access dead object` or plugin error.

A snapshot whose page scrolls inside an element of its own (not the
window) is placed through Zotero's navigation instead (`last.reason:
"element"`); it is unit-tested, and live only if such a page is at hand.

## 8. Partial automatic follow in split view (issue #285)

Use baseline section 0, muted local System voices and disposable fixtures.
Record the Player letter and `diagnostics.pluginPlayer()` followMode,
the spoken segment, and the page or physical scroll offset of **each**
pane before and after each action. Wait for smooth scrolls to settle.
An unchanged offset proves stillness only when the next target is elsewhere.

1. With the default A, split a PDF, browse a distant page before Play
   in the second pane and start a new session with Shift+Space. Expect P
   with the second pane still on its reference page. With default M,
   only panes showing the spoken sentence start following.
2. Browse one pane. Expect P and `aria-pressed="mixed"`. Leave a figure
   there and observe a later sentence in the other pane. Browse the same
   pane again, then pause and resume. Expect P and the figure still there.
   Repeat with the other pane as the reference.
3. While paused in P, Shift+R and a Skip each locate only the following
   pane. Browse that pane too and expect M. Shift+R then locates only
   the most recently used pane. A paused Skip in M keeps both offsets.
   Clicking P or M, Shift+M from P, and Shift+Enter each return both
   panes to A. A click on A enters M.
4. Split an active single-pane session in A and M. Expect the new pane
   to inherit the original choice. In P, close the split. Expect the
   surviving pane's own A or M. Changing split orientation retains the
   two choices. Switching one pane to Reading Mode retains its choice.
5. Exercise the same P behavior in scrolled and paginated EPUB and a
   web snapshot. Observe a real page turn or vertical displacement in
   the following pane. Record any fixture or input limitation explicitly.
6. Close fixtures, restore the exact baseline and review new errors under
   the usual isolation. Visual animation comfort remains a human judgment.

## 9. Line following inside a snapshot element (#301)

1. Import the [internal-scroller snapshot](../../fixtures/snapshot-internal-scroller.html).
   Its viewport-sized document holds a scrollable article. In A,
   select Scroll at every line and show genuinely timed words. Record
   the article offset and the current word rectangle for two words on
   one line, then for a word on a later line. Expect one placement per
   line, the later word in view, and no root scroll. In M the same word
   changes leave the article still. Remove the fixture and restore the
   Follow and highlight settings.
2. If the AudioContext stays suspended, record natural playback as
   unverified. Drive the manager with the actual local Provider timestamp
   indices, compose the reader snapshot and deliver it to the attached
   view. Narrow the article until two words share a line and a later
   word in that Segment starts below the article. Measure the full word
   rectangle and article offset before and after each delivery. The
   later word must finish inside the viewport, with the root still at
   zero. Switching to M must keep both scroll offsets fixed.

## A scrolling article and a one-time return (10 and 11)

For each item take [baseline 0](../baseline.md) in an offline READY
profile. Keep the WebDAV folder off, volume zero and speed 1×. Use
only the silent loopback voice in
`test/zotero-dev/scripts/replacements/fake-kokoro-server.mjs`.
Use the trusted keys and physical offsets in `285-01-driver.js`.
Record `diagnostics.pluginPlayer()` `followMode`, the target range and
the actual offsets alongside `diagnostics.autoScroll()`. If the target
or the playback interval cannot be observed, mark it NOT TESTABLE.

### 10 — Reach a sentence inside a scrolling article (#517)

Start each run with an empty disposable library, Zotero sync off and
external traffic blocked. Follow the [kit](../scripts/player-following/README.md)
with `issue: 517` and `mode: snapshot` for both runs.

For the normal run, execute
`python3 test/fixtures/reader-regressions/prepare.py` and pass the printed
scratch directory as `inputs` to `flw-open.js`. Its generated
`snapshot-internal-scroller.html` has the required first, interior and last
targets (`p0`, `p12`, `p24`). The same filename directly under
`test/fixtures/` lacks those IDs. Expect one parent, one snapshot and one
listed synthetic voice. In `flw-article.js`, confirm that the root and the
300 px article each scroll. Position the article
100 px below the viewport top with the entire article visible and an
interior target clipped inside it. Use a Floating panel clear of the article.

- Set Reading line 50% and **Scroll at every sentence**. In A,
  start at the clipped sentence's native source position. Expect the
  article's `scrollTop` to increase and the sentence center to reach
  the article midpoint within 1 CSS px. Measure the displayed range
  against the article and the window. The root must stay still.
- In M, pause and scroll the article away. Press Shift+R once. Expect
  the sentence visible inside the article again with no root movement,
  M and pause retained.
- In M, Skip to the first sentence and set the article offset to zero.
  Hide its top above the window. Press Shift+R. Expect the root to
  reveal it. Repeat at the bottom with the last sentence and maximum
  inner offset. Both ranges must finish fully visible without a second
  keypress. Fixed roots are local in `test/read-aloud/dom-follow.test.ts`.
  Run the cleanup below.

**Independent failed import control (#529).** Finish the normal run and
its cleanup first. In the dedicated offline test instance only, take
baseline 0 again with fresh runner state and an empty library. Repeat
gate, baseline and stage with the same parameters and a fresh copy of
the valid generated snapshot. Allow only the kit's temporary settings
and guards, one real parent and the temporary override below.

For one `flw-open.js` invocation, save the original
`Zotero.Attachments.importSnapshotFromFile` reference and wrap it in
memory inside `try`/`finally`. Let the kit save the document normally.
Before rejecting, look up `parentItemID` in Zotero. Require the new
`Harbor crossing` document in the test library and match its ID, key
and library ID to `state.highlightCase.parent` (`id`, `key`, `lib`).
Require `file` to be this run's exact path to
`inputs/snapshot-internal-scroller.html` and `url` to be its canonical
local `file:` URI. Check the same title, `text/html` and `utf-8` as in
the normal run.

Reject only that single matching call immediately with a distinct
test error. Pass every other call through unchanged. In `finally`,
immediately restore the original method and verify reference equality
even if opening fails. Require exactly one call, one rejection and
that error from `flw-open.js`. Record the saved parent ID. Expect one
document, no `state.fixture`, no attachments, notes or readers. Never
fabricate runner state or manually remove a child to meet this check.
Keep the real lookup, teardown, erase and audit in place.

Keep runner state and go directly to `flw-teardown.js`. Expect
`ok: true`, `parentGone: true`, `exact: true` and `idle: true`. Verify
the recorded ID is absent and the library empty. If removal fails,
retain state for retry and do not accept a clean audit. After successful
teardown, finish the kit's idle, stub shutdown, same-XPI reinstall,
gate and audit sequence. Require `ok: true`, no preference differences,
zero attachments, readers and Position rows, and the WebDAV folder off.
Remove the scratch copy and check [cleanup 7](../cleanup.md).
Keep erase failures and unrelated records in the offline VM test
`test/player-following-cleanup.test.ts`.

### 11 — Return once between sentences in M (#526)

In `test/fixtures/fixture-c.pdf` and the scrolled
`test/fixtures/return-key/return-key.epub`, use two consecutive
sentences in one paragraph whose Reading line targets differ. Set
**Pause between sentences** to 4,000 ms. Choose persistent M with Shift+M
from A before browsing away from the first sentence during Reading.
Use `188-04-shiftR-once-m.js` for the key and
`waiting-highlight/sequence.js` for the interval observation.

1. Require `diagnostics.engine()` session `inGap: true`,
   `gaps.last.ms: 4000`, the manager's active Segment null and the
   previous Highlight retained. Save the offset and
   `diagnostics.position()` fixture row. Press trusted Shift+R once
   early in this interval.
2. Expect an immediate return to the previous highlighted sentence
   **during the gap**. Record key and movement times against the gap
   boundaries. M must remain, the stored Position must be unchanged
   and no new sentence may start on the key.
3. Record the settled offset, then confirm the next sentence actually
   starts and its Highlight changes. Expect M and no further scroll
   (within 1 CSS px). Exact scheduling and superseding Skips are local
   in `test/read-aloud/{dom-follow,pdf-follow}.test.ts`.

### 12 — Resume automatic follow after browsing (#664)

Run [baseline 0](../baseline.md) on an empty disposable profile with
sync and WebDAV off, volume zero and the silent loopback voice from
item 11. Use the same PDF and scrolled EPUB fixtures. Keep the reader
selected. Check the running clock, the view snapshot's `openReaderRun`,
the actual page offsets and the Player button after its next poll.
Record the spoken text rectangles and the part of the pane clear of the
Player. Use trusted input. Identify any controlled viewport setup.

1. Set *Scroll at every sentence*. While listening in A, browse in a
   single pane. Expect M, `temporaryManual: true` in the Player snapshot,
   `temporary: true` in the Follow diagnostic and the temporary tooltip
   matching the accessible label. Leave the sentence visible away from
   the reading line. Verify no immediate return. At the next spoken
   sentence expect A, `temporary: false`, `reason: advance` and placement
   of that sentence at the reading line. Repeat for both formats.
2. Move the entire sentence off screen. The next sentence leaves M and
   the offset unchanged. Return once with Shift+R. Expect temporary M
   until the next natural advance from visible text. Then choose M
   explicitly and browse with the text still visible. The next sentence
   must leave M, the persistent tooltip and the page offset unchanged.
3. With *Scroll at every line* and word highlighting, browse within a
   multi-line sentence. Confirm a timed word on the same line leaves M
   and a word moving to another line restores A. Record the physical
   offset and new target. Use a scrolled EPUB or PDF with measured lines.

Keep the timing, clipping, Skip, Jump, split and pause matrix in
`test/read-aloud/{dom-follow,sentence-in-view,engine/engine}.test.ts`.
Report motion comfort separately as a human judgment.

### 13 — Follow a visible sentence when playback starts (#697)

Use [baseline 0](../baseline.md), the silent local voice and the two
fixtures from item 12. Keep WebDAV and sync off. Use *Scroll at every
sentence* with a 50% Reading line. Allow controlled starting offsets.
Record real clock progress, the Player letter, the Follow diagnostic
and settled offsets for each pane. A waiting Highlight cannot establish
speech onset.

1. In a scrolled EPUB, start at a visible selection in M using the Player
   or Shift+Space. Verify the actual spoken text matches the selection,
   the Player shows A and Follow reports `reason: start`. Check the
   sentence moves to the reading line from an interior offset.
2. In a PDF, pause in explicit M with the sentence visible away from the
   reading line. Continue with the other playback control. Expect A,
   `reason: start` and physical movement to the reading line. Repeat
   with the sentence off screen. Expect M and no movement.
3. In a split PDF, leave a reference pane on a distant page and the
   spoken sentence visible in the other pane. Start from M. Verify P,
   the reference offset unchanged within 1 CSS px and the following pane
   at the reading line. Stop and start again in that tab. Verify P and
   the unchanged reference page. Close and recreate the split. Repeat
   the M to P check with a visible sentence 70 px off the reading line.
   Require placement within 1 CSS px and the reference page still in
   place.

Keep delayed input, Retry, Skip, Jump, line timing, clipping and other
layouts in the local Follow and Engine tests. Judge motion comfort by
eye only.

### Cleanup after items 10–13

Close the Player and tab. Erase the fixture and any snapshot parent
([3.26](playback.md)). Delete the scratch copy, stop the stub and
remove fixture Position rows and tombstones. Restore flow, layout,
Follow, pause, voice, speed and volume prefs with user flags, memory
last. Check baseline row and reader counts, folder off and
[cleanup 7](../cleanup.md).
