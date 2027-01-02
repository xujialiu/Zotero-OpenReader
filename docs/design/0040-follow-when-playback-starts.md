# Following a visible sentence when playback starts

*See the [engineering decision](../adr/0040-follow-when-playback-starts.md).*

You pause to look up a word, scroll a little and press Play. If you
can still see any of the sentence when the voice resumes, the Player
switches from **M** to **A**. If you scrolled away to a figure, you
can keep looking at it while you listen.

If the Player already shows **A**, it keeps following. For example,
when you continue a book from another chapter, the page moves to the
sentence you are about to hear.

## When the Player checks

| What you do | When a manual pane can start following |
| --- | --- |
| Press Play for the first time, after Stop or after a pause | When the voice starts, even halfway through a sentence |
| Read from a selection or continue from another device's position | When you hear the sentence at the new position |
| Skip a sentence or paragraph while listening | When the voice starts at the destination |
| Skip or change voices while paused | When you resume playback |
| Press Retry after playback fails | When the voice starts again |

The rule applies even if you chose M yourself or set Manual-scroll as
your default. Changing voices or speed while listening and continuing
after a network delay do not trigger another check.

## What counts as visible

The sentence may light up while you wait for audio. What matters is
what you can see when you hear it. Even a few letters count. Text
behind the Player and empty space between columns do not.

Once the pane follows, your usual scroll style applies immediately.
With *Scroll at every sentence*, the sentence moves to the reading
line. With *Scroll when outside the view*, a fully visible sentence
stays put.

## If you take control while waiting

Choose M after pressing Play and the page stays where you put it, even
if the sentence is visible. The next time you ask the voice to start,
the Player checks again.

If you scroll a little and stop before the voice starts, a visible
sentence still brings you back to A. If you are still scrolling when
the voice starts, you keep control. Letting go will not move the page.
The usual rules for browsing while listening still apply.

## Two panes

You can put a chart in one pane before pressing Play. Even with
Auto-scroll as your default, the pane you moved stays on the chart
if the spoken sentence is elsewhere. The other pane can follow.
Stop and start again in the same tab and each pane keeps its choice
until the voice starts and the Player checks again. Closing the
document and opening it again uses your default.

Suppose both panes are in M. On the left you can see the sentence you
selected. On the right you are looking at a chart. When the voice starts,
the left pane follows, the chart stays put and the Player shows **P**.
If both panes show part of the sentence, both follow and you see **A**.
In a split PDF, a pane that starts following moves straight to its
first target. Later sentences scroll as usual.

## While you keep listening

Reading straight through to the next sentence keeps the
[existing browsing rules](0037-resuming-follow-after-browsing.md).
If you chose M yourself, simply hearing the next sentence on the page
will leave you in M. If you scrolled during narration in a single pane,
the voice can still take you across a page turn when the text it just
read is visible.
