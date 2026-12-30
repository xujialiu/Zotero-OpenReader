# Resuming automatic follow after browsing

*See the [engineering decision](../adr/0037-resuming-follow-after-browsing.md).*

You are listening to a paper in a single pane with **A** on and
*Scroll at every sentence* selected. You scroll a little to see a
heading. The Player shows **M** and the page stays where you put it
while the voice finishes the sentence. If you can still see part of
that sentence when the next one starts, the Player returns to **A**
and brings the new sentence into view, even across a page turn.

This is **temporary manual follow**. Suppose instead you scroll ahead
to a figure. While the voice reads text you cannot see, the page stays
on the figure. Scrolling back to the spoken sentence leaves you in M
until the narration advances. If the voice catches up with you first,
you get to hear the visible sentence before the page follows again.

## Which words count

The scroll style determines when to check and which text to look for.

| Scroll style | When to check | What must still be visible |
| --- | --- | --- |
| Every sentence or when outside the view | The next sentence starts | Part of the sentence just read |
| Every line with a highlighted word | The word moves to a new line | Part of the line just read |
| Every line without word highlighting or word timings | The next sentence starts | Part of the sentence just read |

With word highlighting and *Scroll at every line*, two short sentences
on the same line keep M until the voice reaches another line. In a
long sentence, seeing an earlier line alone does not count.

The next sentence may light up while its audio loads. You can keep
browsing until the voice actually starts it. That is when the view
matters. Switching tabs, zooming or changing the scroll style cannot
restore A on its own.

Even a few letters at the edge of the view count. White space between
columns or pages and text hidden behind the Player's top or bottom bar
do not. If you are still scrolling when the voice moves on, that
chance passes. Letting go leaves the page still. If the reader cannot
tell which text is visible, it also waits for the next check.

Once A returns, the usual scroll style applies. Scrolling at every
sentence or line brings the new text to the reading line. With *Scroll
when outside the view*, a fully visible new sentence stays where it
is, even as M changes to A. Paginated EPUBs still turn by page.

## What keeps the chance to resume

Any manual browsing that takes you out of A during narration in a
single pane gives you temporary manual follow. That includes dragging
the scrollbar, turning a page, using the outline or going to a search
result. A pause between sentences or paragraphs is part of narration.

- **Pausing** keeps temporary manual follow. Pressing Play leaves the
  page in place. If you were in A and first browse while paused, you
  get persistent manual follow instead.
- **Skipping** changes what you hear without moving the page. **Shift+R**
  shows the reading position once. Neither restores A. The same goes
  for reading from a selection or picking up another device's position
  in the same reading session. The next check comes when the voice
  advances naturally from the new position.
- **Stop** ends the chance to resume automatically. Starting again in
  the same single pane keeps M.
- **Opening a split** in temporary manual follow leaves both panes
  manual and ends the chance to resume automatically. Closing the split
  keeps the remaining pane's choice. A reference page stays put.
  The usual [split view controls](0030-follow-in-split-view.md) apply.

## Choosing to stay in M

Click A or press Shift+M to choose **persistent manual follow**.
Starting with Manual-scroll as the default gives you the same choice.
You can scroll back to the spoken sentence and keep reading along
without the page moving on its own.

In either kind of M, click M, press Shift+M or use Shift+Enter to
return to the reading position and follow immediately. If reading
was paused, it stays paused.

## Why keep one letter

[The original rule for M](0011-manual-follow-stays-manual.md) made the
letter predictable but required a click or shortcut after every small
adjustment. Keeping M for both cases means it always tells you who
controls the page right now. The letter alone cannot tell you what
will happen next. In temporary manual follow, the tooltip and screen
reader description explain when automatic follow can resume. There
is no extra setting to manage.
