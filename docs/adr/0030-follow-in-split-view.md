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

The follow default is applied when a new split Reading session starts.
Browsing before Play can position the two panes for reference. It does
not supply the follow choice for the new session. Pause and resume keep
the individual choices. Creating a second pane during a session copies
the first pane's choice. Removing it preserves the surviving pane's
choice. These rules extend the [tab-level behavior](../design/0011-manual-follow-stays-manual.md)
for split documents.

An explicit one-time locate targets the following panes in A and P. In
M it targets the most recently browsed or focused pane. A wheel can
move a pane without giving it keyboard focus. Before any pane interaction
is observed, use Zotero's last active pane, the target of its native lock (`reader.js:83375–83377,84257–84259`).
A Skip targets the following panes only. The combined return-and-follow
action and toggling P or M to A explicitly locate both. A focus change
alone never transfers follow from one pane to the other.
