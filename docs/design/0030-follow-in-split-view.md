# Following in split view

*See the [engineering decision](../adr/0030-follow-in-split-view.md).*

Suppose a paper discusses a figure three pages ahead. Start listening
with automatic scrolling on. Both panes follow the spoken sentence.
Scroll either pane to the figure and leave it there. The other pane
continues to follow the narration. The Player now shows **P** for
**partial automatic follow**. You can keep browsing in the figure pane
for as long as you like. If you also turn the page by hand in the pane
that is following, the Player shows **M** and you control both panes.

The same choices apply to side-by-side and stacked panes in every
document that Zotero can split. Wheel scrolling, dragging a scrollbar,
turning a page or jumping through the outline gives you control of the
pane you moved. Clicking in a pane or selecting text to inspect it
preserves its follow choice. Automatic scrolling also preserves it.

| Player | Panes following | Click the letter or press Shift+M | Press Shift+R to locate once |
| --- | --- | --- | --- |
| **A** | Both | Both become manual | Locate in both panes |
| **P** | One | Both return to the spoken sentence and follow | Locate only in the pane that follows |
| **M** | Neither | Both return to the spoken sentence and follow | Locate only in the last pane you used |

Locating once keeps the current letter. Shift+Enter returns both panes
to the spoken sentence and sets A. Skipping a sentence or paragraph
moves only the panes that follow. These navigation actions also work
while paused and leave the audio paused.

When a PDF sentence is wider than the pane, centering the sentence can
still hide the word you hear. With word timings, a pane that follows
moves sideways only when the current word crosses an edge, just enough
to reveal it. The Reading line stays the same and a manual pane stays
put. Without word timings, the usual sentence placement still applies.

During a pause between sentences or paragraphs, Shift+R takes you
straight to the sentence still highlighted in the panes listed above.
Waiting would take you to the next sentence instead. In **M** the page
stays put when that next sentence starts.

## Starting and changing the split

Starting a new reading session in split view uses the saved default
follow choice, whether you start with Shift+Space or the Player. With
the default set to A, both panes follow even if you turned pages before
pressing Play. With the default set to M, both panes start in M.
Pausing keeps each pane's choice. When playback starts or resumes,
[each manual pane showing the sentence can follow](0040-follow-when-playback-starts.md).

If you split a document during a reading session, the new pane inherits
the original pane's choice. When you close the split, the remaining
pane keeps its choice. For example, if that pane held the figure in P,
it stays on the figure and the Player shows M.

A fixed reading pane would make the side you chose for the figure
matter. Here either side can hold it. Clicking M or P brings both panes
back. To keep a figure open again, browse to it in either pane.
