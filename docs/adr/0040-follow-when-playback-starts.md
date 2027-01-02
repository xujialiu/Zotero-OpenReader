---
status: accepted
date: 2027-01-02
---

# Check the destination sentence when playback starts

*See the [product decision](../design/0040-follow-when-playback-starts.md).*

At the first speech of a new or restarted Reading session, a resume,
a Jump or a Skip during narration, check the spoken Segment in each
manual pane. This includes a resume in the middle of the same Segment.
Both temporary and persistent manual follow qualify, including M from
the default follow choice. The reader can start at visible text without
a second command to restore Follow.

Use the view at speech onset. A selection can resolve to a different
Segment and the reader can scroll while the Highlight waits for audio.
The [waiting Highlight](../../notes/NOTES_2027-01-01.md) shares a
snapshot across views (Zotero 11.0.1, `resource/reader/reader.js:89638–89668`).
Measure the actual text fragments in each displayed pane before moving
it. Any visible portion of the destination sentence qualifies, including
with *Scroll at every line*. Exclude clipped text and the area covered
by a docked Player bar.

Enable automatic follow independently for each qualifying pane and
apply its scroll style immediately. Derive A, P or M as in
[ADR 0030](0030-follow-in-split-view.md). A combined return to both
panes would lose a reference page and could move a fully visible
sentence even with *Scroll when outside the view*.

Keep [ADR 0037](0037-resuming-follow-after-browsing.md) for natural
progress. Only temporary manual follow can resume that way, using the
preceding sentence or line. A destination check at every sentence
would override an explicit choice of M during uninterrupted reading.
