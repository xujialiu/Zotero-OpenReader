[Checklist index](../README.md) · [Scripts](../scripts/manual-follow/README.md)

## 3i. Manual navigation while the sentence remains visible (issue #100)

Run baseline section 0 and cleanup section 7. Use disposable PDF and EPUB
fixtures, all three scroll styles and both EPUB flows. Save original
preferences (including user-value flags), transport/bookmark/view state
before changing them. No WebDAV upload or full-checklist pass is required.

Historical evidence: beta2 report (2026-09-13, 1.12.6-beta2 manual-follow)
and [reusable scripts](../scripts/manual-follow/README.md). The beta2
teardown failure is retained; earlier PASS rows are not a fresh pass.

The beta3 combined-build pass (2026-09-13, 1.12.6-beta3 manual-follow)
rechecked the core behavior and closed the fixture readers without new
dead-object errors. Natural input/animation and the explicitly listed
bridge/fixture gaps remain distinct from that mechanism verification.
The later owner follow-up adds automatic resumption on reentry. Beta2/3
record the earlier persistent disengagement behavior and do not verify
this follow-up.

The beta4 reentry pass (2026-09-13, 1.12.6-beta4 manual-follow)
verified automatic viewport reentry and controlled sentence-state reentry;
natural audio progression was unavailable and is not a live PASS.

The historical merged 1.12.7-beta check (2026-09-13, 1.12.7-beta manual-follow)
establishes final installation identity, both settings features, one PDF
and one scrolled EPUB reentry cycle, and clean restoration. The broader
beta4 mode matrix applies to its unchanged follow code.

Issue #153 supersedes #100/#107's visibility recovery and resume policy.
Issue #664 adds temporary manual follow during single-pane narration.
See [Player following](player-following.md), item 12, for the live checks.
Keep the original section numbers for links to historical reports.

### 3i.1. Default and help

The old keep-following switch is removed. Default scrolling applies to
new tabs and new split reading sessions. Changing it leaves current
choices alone.

### 3i.2. Partial disappearance and reentry

Any trusted manual scrolling enters M immediately in both formats and both
EPUB flows. In temporary manual follow, a natural advance restores A
only if some of the preceding sentence or line is still visible.
Returning it to view alone leaves M in place.

### 3i.3. Whole sentence

Automatic mode still uses complete sentence geometry, with real word timing
for oversized sentences. Test the visibility of individual text
fragments for recovery. Empty space between columns does not count.

### 3i.4. Gesture priority

Wheel, navigation keys, scrollbar/selection-edge/hand dragging and semantic
navigation enter M. Releasing input does not restore A. Native return values
and Promise identity remain intact; smoothness is a human-only observation.

### 3i.5. Navigation and pagination

Preserve native navigation and EPUB pagination. Skip in M changes the spoken
segment without positioning; skip in A locates it. Shift+R locates once and
preserves A/M; Shift+Enter locates and restores A, including while paused.

### 3i.6. Persistent disengagement

Choosing M explicitly, starting with default M or browsing out of A
while paused keeps M until an explicit switch to A. Shift+M and the
Player A/M control share the same action. Style changes preserve M.

### 3i.7. Automatic movement and lifecycle

Automatic scroll callbacks do not disengage. Stop/restart and tab switching
preserve the letter in one pane. Stop and opening a split clear temporary
manual follow. Each split pane keeps its choice. Reopening the document
uses the current default. Verify clean teardown.

### 3i.8. Paused stillness and playback resume

Pause cancels pending movement. Resume in M leaves the page alone; resume
in A retains following. One-time and combined return work while paused
without starting audio. Verify both actual Player and shortcut paths.
