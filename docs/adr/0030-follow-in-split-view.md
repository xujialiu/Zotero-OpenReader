---
status: accepted
date: 2026-12-02
issue: 285
---

# Track follow choice per pane in split view

*See the [split-view controls](../design/0030-follow-in-split-view.md).*

Each logical pane in a split reader has its own automatic or manual
follow choice. The Player derives A, P or M from how many visible panes
follow. P needs to distinguish which pane follows. A single three-valued
field on the reader would lose that information. The saved default
remains a choice between automatic and manual.

Zotero 10.0.9 broadcasts a Read Aloud snapshot to every instantiated
view, including the base views behind Reading Mode
(`resource/reader/reader.js:83381–83401,83990–83995`). Preserve that
broadcast for highlights. Gate automatic scrolls and pending returns by
logical pane. A manual navigation cancels that pane's pending scrolls.
Switching its rendering surface in Reading Mode keeps its follow choice.
All of the Player layouts and shortcuts use the same pane choices.

At the start of a split Reading session, preserve manual browsing before
Play and apply the default to untouched panes. Pause keeps the individual
choices. [ADR 0040](0040-follow-when-playback-starts.md) revises the
original reset of both panes and governs Follow at speech onset.
Creating a second pane during a session copies the first pane's choice.
Removing it preserves the surviving pane's choice. These rules extend
the [tab-level behavior](../design/0011-manual-follow-stays-manual.md)
for split documents.

An explicit one-time locate targets the following panes in A and P. In
M it targets the most recently browsed or focused pane. A wheel can
move a pane without giving it keyboard focus. Before any pane interaction
is observed, use Zotero's last active pane, the target of its native lock (`reader.js:83375–83377,84257–84259`).
A Skip locates the destination in the following panes. Manual panes
remain eligible for the separate check at speech onset. The combined
return-and-follow action and toggling P or M to A explicitly locate both.
A focus change alone never transfers follow from one pane to the other.

## Placement within a pane (2026-12-26)

For a PDF sentence wider than the pane (#518), a real word timing
supplies the horizontal target. Move only far enough to expose the word
when it crosses an edge. A whole-sentence timing cannot locate a word.
Keep the chosen vertical scroll style and the same pane selection.

During a configured pause (#526), Zotero 10.0.11 clears the active
Segment but retains the Highlight in both views
(`resource/reader/reader.js:82747–82757,53307–53342,76508–76532`).
Consume Shift+R immediately using each targeted pane's retained sentence.
Publishing the Segment again could rewrite the Position (`83961–83966`).
Deferring the return would move a manual pane at the next sentence.
Preserve the Follow choice and audio state.
