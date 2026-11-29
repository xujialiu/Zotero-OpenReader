---
status: accepted
date: 2026-11-29
issue: 267
---

# EPUB footnote markers and text have distinct reading controls

*The listening choices are in [design 0027](../design/0027-epub-footnote-markers-and-text.md).*

Zotero 10.0.9 packs several EPUB note types into one note block. Its
link resolver also records some bibliography and glossary links as refs,
and may resolve an unknown file by fragment alone. Original book sections
retain explicit EPUB and ARIA roles even when off screen. See
[the offline examples](../../notes/NOTES_2026-11-29.md). The installed
document worker assigns the CFI steps and note types at
`worker.js:164873–164937,165488–165555,165637–165718`.

Keep two independent, default-off settings. Treat footnotes, endnotes and
generic notes alike. Resolve the book's local links by file and fragment.
Apply marker omissions only to source text that survives Zotero's own
Segmentation. Map normalized offsets through the original chain, retain
them through long-Segment subdivision, and honor explicit Replacements
when preparing the speech for each voice (ADR 0023).

Keep omitted note Segments available to Zotero's start-position lookup
and remove them when publishing the list to the manager. This keeps the
same source objects for Highlight and Position and maps a selection inside
a note to the next surviving sentence. At the end of the book there is
no next sentence. The native lookup alone would return the last Segment
(`reader.js:71375–71386,84121–84143,84190–84200`). Filtering audio
requests alone would also leave a navigation stop and a silent clip for
each note. Filtering the shared document structure would affect Reading
Mode.

Use the existing Reading guard before writing either setting. Cancel
retains the current value. Close and continue closes the named EPUB
players and rechecks the change. This avoids replacing an active list
whose playback and Prefetch use indices.
