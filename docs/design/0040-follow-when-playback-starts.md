# Following a visible sentence when playback starts

*See the [engineering decision](../adr/0040-follow-when-playback-starts.md).*

You pause to look up a word, scroll a little and press Play. If you
can still see any of the sentence when the voice resumes, the Player
switches from **M** to **A**. If you scrolled away to a figure, you
can keep looking at it while you listen.

The same rule applies when you start reading a document, start again
after Stop, read from a selection, pick up another device's reading
position or skip a sentence or paragraph while listening. It applies
even if you chose M yourself or set Manual-scroll as your default.
To keep scrolling by hand through a visible passage, choose M once
the voice starts.

## What counts as visible

The sentence may light up while you wait for audio. What matters is
what you can see when you hear it. Even a few letters count. Text
behind the Player's top or bottom bar and empty space between columns
do not.

Once the pane follows, your usual scroll style applies immediately.
With *Scroll at every sentence*, the sentence moves to the reading
line. With *Scroll when outside the view*, a fully visible sentence
stays put.

## Two panes

Suppose both panes are in M. On the left you can see the sentence you
selected. On the right you are looking at a chart. When the voice starts,
the left pane follows, the chart stays put and the Player shows **P**.
If both panes show part of the sentence, both follow and you see **A**.

## While you keep listening

Reading straight through to the next sentence keeps the
[existing browsing rules](0037-resuming-follow-after-browsing.md).
If you chose M yourself, simply hearing the next sentence on the page
will leave you in M. If you scrolled during narration in a single pane,
the voice can still take you across a page turn when the text it just
read is visible.
