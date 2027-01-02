---
status: accepted
date: 2027-01-02
issue: 697
---

# Check the destination sentence when playback starts

*See the [product decision](../design/0040-follow-when-playback-starts.md).*

Check each manual pane once when speech starts in response to Play,
resume, Jump, Skip during narration or an explicit Retry after failure.
This includes Play after Stop and resuming in the middle of a Segment.
Both temporary and persistent manual follow qualify, including M from
the default follow choice. The reader can start at visible text without
a second command to restore Follow. A pane already following continues
to follow even when the target is outside its view.

## Which action prompted speech

A Handoff during narration, a speed change and automatic recovery from
buffering continue the same reading. Starting another audio source alone
cannot trigger a check. A Skip or voice choice that leaves playback
paused waits for the next Play.

An explicit choice of M after the request takes precedence over that
request, including during preparation. A later request gets its own
check. If manual navigation is in progress at speech onset, skip the
check for that pane. Keep its existing kind of manual follow. Completing
the gesture cannot replay the check. A gesture that ended before speech
leaves the pane eligible. Only an explicit switch to M overrides the
pending request after scrolling has settled.

## Which panes can follow

Read the default when the document opens. Keep each logical pane's
choice across Stop, including which pane follows in P. Reapplying
the default at Play could move a reference pane to the waiting
Highlight before speech starts, making the visibility test meaningless.

Use the view at speech onset. A selection can resolve to a different
Segment and the reader can scroll while the Highlight waits for audio.
The [waiting Highlight](../../notes/NOTES_2027-01-01.md) shares a
snapshot across views (Zotero 11.0.1, `resource/reader/reader.js:89638–89668`).
Measure the actual text fragments in each displayed pane before moving
it. Any visible portion of the destination sentence qualifies, including
with *Scroll at every line*. Exclude clipped text and text hidden by
the Player.

Enable automatic follow independently for each qualifying pane and
apply its scroll style immediately. Derive A, P or M as in
[ADR 0030](0030-follow-in-split-view.md). A combined return to both
panes would lose a reference page and could move a fully visible
sentence even with *Scroll when outside the view*.

In a split PDF, use instant placement for the first target on a
transition from M at speech onset. In the [split test](../../notes/NOTES_2027-01-02.md),
a smooth scroll could leave the pane at its old offset. Subsequent
words see a sentence already on screen and have no reason to place
it again. Keep the usual placement calculation and subsequent smooth
scrolling.

Keep [ADR 0037](0037-resuming-follow-after-browsing.md) for natural
progress. Only temporary manual follow can resume that way, using the
preceding sentence or line. A destination check at every sentence
would override an explicit choice of M during uninterrupted reading.
