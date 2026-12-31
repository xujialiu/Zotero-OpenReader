---
status: accepted
date: 2026-12-31
issue: 670
---

# Verify a PDF Position against the local reading list

*See the [product decision](../design/0039-pdf-positions.md).*

Use the [version 1 Positions File](../spec/SYNC-FORMAT.md#610-pdf-positions)
and preserve the attachment file for desktop readers. The original bytes
identify the PDF. Canonical serialization strips extra fields and a higher
version would interrupt EPUB sync. A desktop point has neither a quotation
nor an edition, so only an actual reading can supply the new item.

Keep Zotero's [Document analysis](0003-built-to-the-owners-preference-moving-off-read-aloud.md).
A PDFKit offset and a phone layout index cannot be applied to Zotero's
text. Even an SDT point at a shared boundary can select the preceding
Segment. Both native lookups compare Segment ends inclusively
(`resource/reader/reader.js`, 10.0.12 lines 71375–71386 and 11.0.1
lines 69808–69819).

Use the active Segment and its enclosing source chain for capture.
For resume, verify the complete quotation when the actual Segment list
is available, before the controller starts. Check all occurrences on
the indicated page and require context to break ties. Preserve source
indices until the [filtered list](0038-preparing-long-books.md) maps
the matched index. Omitted text cannot supply a target. A different
Segmentation can repeat the start of the receiving sentence.

A Jump in a paused session resumes playback itself (10.0.12 lines
82675–82696 and 11.0.1 lines 86467–86488). A second toggle would pause
it again. Receiving or replaying the same sentence leaves the remote
Stamp intact. The [measurements](../../notes/NOTES_2026-12-31.md)
cover page projection and a partial match accepted by EPUB alignment.
