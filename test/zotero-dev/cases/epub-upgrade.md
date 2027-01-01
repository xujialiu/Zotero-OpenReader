[Checklist index](../README.md) · [Baseline](../baseline.md) ·
[Script kit](../scripts/epub-upgrade/README.md) · [Cleanup](../cleanup.md)

## Continue Reading an EPUB across an upgrade (issues #695 and #696)

Use a disposable Zotero 11.0.1 with the pre-repair 1.18.7-beta XPI.
Use only the READY session command. Complete baseline 0, including the
audio probe on the inline control. Keep WebDAV off,
Zotero sync off, both paid tiers off and plugin volume zero. Use only a
listed local macOS System voice. Verify those settings, startup (every
step OK), installed XPI and bundle hashes before and after each install.
Verify the candidate's EPUB worker hash too. Leave the system volume
alone. Use sentence Highlight, automatic Follow, no Replacements and
all five EPUB omission choices off.

Generate separate books using
`python3 test/fixtures/epub-upgrade/build.py PATH --copy N` with a new
path and number per book. Both chapters are titled “Field notes”.
Use the second chapter, `east.xhtml`. A list in the first chapter
changes the later indices and repeats two terms in a different order.
For the unaffected control, generate the [inline book](epub-descriptions.md).
For the long book use the approved local copies specified in the brief.
Use `--long` for a synthetic rehearsal when those are unavailable.
Report the requested long-book items separately as NOT TESTABLE then.
Verify distinct document IDs before seeding any Positions. Never put
private text, paths, selectors, IDs, screenshots or raw results in the
kit or report. Use labels, counts, indices and equality checks.

**Order.** Seed the closed readers in items 1, 3, 4 and 7 on the old
build. Prepare the idle readers in items 1 and 5 and the paused readers in
item 2 last. Install the candidate once with `zotero_plugin_install`.
Keep the idle and paused readers open through installation.
Play only one at a time. Preserve the same item on every reopen. Do
not clear any reader caches or set the start index. Allow only fixture
imports, navigation, Reading, their local records, the test preferences
and reversible observation hooks. Use the approved disposable copies
only. The original files and native disk packs must keep their hashes
from the end of initial extraction through the final check.

**Evidence for each start.** Start sampling with the action. Record
the first observed playing Segment and subsequent ones in order.
Sampling cannot exclude events between observations. Match the live
controller and active Segment to
`diagnostics.engine()` (voice, position, playing, paused, error, audio
state and advancing playback time). Separate waiting Highlight and
Prefetch from audio starts. Record the view destination and compare
the rendered sentence Highlight with the intended range and visible
rectangles in the selected, laid-out view. A direct range lookup can
return null even when the rendered Highlight matches. Check the
spotlight text and SVG geometry independently. A paragraph anchor
alone cannot prove the sentence was highlighted.
Check the settled fixture rows on disk. Read `diagnostics.position()`
outside timing windows because it calls the Position sampler.
For every resume, record the independent lookup of the old selector,
the recovered target, the first observed navigation, playing index and
new saved Position. An early visit to the wrong passage fails even if
a later update corrects it.

The short fixture has 19 old Segments and 34 after repair. The
introduction moves from 11 to 16. The merged Segment at 12 becomes
17–24. The second independent tide entry moves from 16 to 29.
These are zero-based indices with the specified settings.

1. **Establish the old reading order.** On the first synthetic book,
   start at “She marked four places on the chart.” in `#approach`.
   Verify a nonzero playing index, then actual progression into one
   merged Segment containing Harbor, Channel, Beacon and Landing in
   that order. Check that the four explanations are absent. Save the
   merged Position and close the tab. On a second book, close on the
   playing introduction instead. Record the two distinct source ranges
   and confirm their local and paired text records have matching stamps
   within each pair. Keep a third book with just its initial pack request
   complete, no Reading, selection or Position. Close the inline
   control's Player and keep its tab open. Confirm neither starts
   audio during the upgrade.
2. **Resume in the same tab.** Use a fourth synthetic book and the
   approved long book. Confirm that each old list merges the terms
   immediately after the specified introduction. In each tab pause
   on the playing introduction, clear the selection and record the CFI
   and old list length. Upgrade with both tabs intact. For each tab,
   check the same reader, a paused session, no new speech requests,
   audio starts or unsolicited navigation and no Position change. Click the
   Player's Play button once. Require the current Engine to play the
   same introductory sentence at its new index, then the first term,
   its complete explanation and the next term. Verify updated Document
   analysis and a complete new list, the original chapter, the visible
   explanation and an advancing clock. Record the introduction's own
   Highlight independently. Pause and confirm playback stops advancing.
   Require `controller.ours` and `controller.live` during playback.
3. **Resume the introduction after closing.** On an independent long
   copy, play the introduction under the old build and close before
   the list. After installation reopen it and the synthetic prose book
   from item 1 in turn. Confirm each old Position survives through idle
   reopen in the plugin store and on disk. A native saved field may
   still be empty at this point. With no selection send one trusted
   Shift+Space to the focused reader. Require normal lookup and first
   audio at the introduction, followed by the first term and explanation
   in the correct chapter.
   On the long tab from item 2 also Skip back to the introduction,
   confirm active and saved targets agree, close, reopen and repeat.
4. **Resume the old combined terms.** On another independent long copy,
   let the old source for the merged terms start. Close while that
   Segment is active. Verify the persisted pair and repeat the idle
   reopen and trusted key check for this copy and the merged book from
   item 1. Confirm the original endpoints miss in the corrected analysis
   and the verified target is the first term in that exact list. Require
   first audio and navigation there, then its explanation. In the small
   book this is Harbor followed by “The east basin holds the ferry
   overnight.” Reject the western Harbor, index zero and any transient
   write of the book start. Confirm the corrected Position persists on
   pause and close. Repeat on a separate short copy closed during the
   old “Slack water.” entry. Resume at that entry and its explanation,
   skipping the earlier “Low water.” entry.
5. **First Play in the idle tab.** In the retained third book, select
   the final sentence of `#approach` and press Play for the first time.
   Check the new list against all four alternating term and explanation
   pairs in `#east`. Let it play from the introduction through Harbor,
   its explanation and Channel. Verify the inline control still uses the
   native pack byte for byte. On a separate synthetic copy, start the
   introduction and close only the Player before installation. The
   first Play afterward in the retained tab must read the same sequence.
6. **Explicit navigation.** Pause in the repaired list. Skip back one
   sentence and check the new target stays paused with a stationary
   clock and no observed playback.
   Select “Mira handed the chart to the pilot.” and use Shift+Space.
   Require the Jump to play the selection and move Highlight there.
   Close only the Player, reopen it and start again from the introduction.
   The same tab must still read the explanations.
7. **Unresolvable Position.** Seed an extra synthetic merged Position
   as in item 1 before upgrading. With its reader closed, retain the
   local Position but withhold only its paired text in the disposable
   store. Verify that prerequisite on idle reopen. Use one trusted
   Shift+Space. Require a visible prompt to select the passage and press
   Play (five-second toast), zero audio starts, no navigation and
   unchanged storage through close.
   Restore the fixture record for cleanup. If the evidence cannot be
   isolated, report NOT TESTABLE and keep the local regression result
   separate.

Finish with [3.26](playback.md#326) and cleanup 7 even after failure.
Remove hooks, close Players and tabs, erase imports and drain writes.
Verify all four Position tables against baseline and report residual
in-memory state. Restore preferences and user flags, including volume
and voice memory, verify WebDAV restoration and idle transports, review
log and error deltas, restore debug state, tab and bounds and confirm
minimization. Report any exception. Release the instance for disposal
and confirm process exit and removal of the session directory separately.

Local checks in `test/read-aloud/epub-upgrade.test.ts` and
`test/index.test.ts` cover pending work, cancellation, failure, a Jump
past an old selection boundary and preservation of a bounded resume.
`test/read-aloud/epub-position-recovery.test.ts` covers missing data
with a valid start, ambiguous matches, filtering and valid index zero
in native and batched preparation. Listening quality and synchronization
by ear require a person.
