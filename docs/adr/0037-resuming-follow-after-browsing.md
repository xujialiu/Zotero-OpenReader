---
status: accepted
date: 2026-12-30
issue: 664
---

# Preserve why a single pane entered manual follow

*See the [product decision](../design/0037-resuming-follow-after-browsing.md).*

The Player's M answers who controls scrolling now. It cannot also
answer whether narration may take control again. Two readers can have
the same sentence in view, one after scrolling to see a heading and
the other after explicitly choosing M. Only the first may return to A
as narration advances naturally. [ADR 0040](0040-follow-when-playback-starts.md)
covers both cases when playback starts or resumes.
This revises the single meaning of M in
[design 0011](../design/0011-manual-follow-stays-manual.md).

## Limit the exception to one reading session

Keep the distinction between temporary and persistent manual follow
local to the current reading session in a single pane. Only manual
browsing out of A during narration can start temporary manual follow.
Further browsing in persistent manual follow cannot change it.
The default follow choice, the Player letter and the number of panes
following remain separate from the permission to resume.

Pausing, locating once, a Skip and a Jump within the session preserve
that permission. A Skip or Jump starts observation at its destination.
Stop or entering split view discards the permission and leaves M in
place. This keeps the pane inheritance and reference pane guarantees
of [ADR 0030](0030-follow-in-split-view.md). No new default or synced
setting is needed.

## Use natural progress as the trigger

A Highlight can precede audio while the Engine waits for a Segment
([#408](https://github.com/xujialiu/Zotero-OpenReader/issues/408)).
It can also outlive the active Segment during a pause between sentences
(Zotero 10.0.11, `resource/reader/reader.js:82747–82757,53307–53342,76508–76532`,
[ADR 0030](0030-follow-in-split-view.md)). A changed Highlight alone
cannot establish that the voice advanced.

At a natural sentence start, test the preceding spoken Segment against
the view **as it is now**. With *Scroll at every line* and a real word
Highlight, use the transition to a different text line and test the
preceding line instead. A sentence change on the same line does not
qualify. Without word highlighting or timings, use sentence starts.

Require a visible portion of an actual text fragment. A bounding box
can include the gap between columns. Ignore text clipped by the view
or covered by a docked Player bar. If visibility is unknown, no text
is visible or a manual gesture is in progress, skip this check. Wait
for the next natural advance. Gesture completion and layout changes
cannot replay a missed check.

On success, resume A and apply the selected scroll style to the new
target. A forced return would move a fully visible sentence even with
*Scroll when outside the view*. Testing the new target for permission
would strand the reader at a page break and could pull a reader away
from a figure as soon as the voice reached that page.
