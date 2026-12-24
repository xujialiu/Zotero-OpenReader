---
status: accepted
date: 2026-12-24
issue: 410
---

# Filter figures at source-backed Reading boundaries

*See the [listening choices](../design/0034-figures.md).*

PDF processor 14 emits one image block for the chart and its selectable
axis text. The caption and the following explanatory note can have
distinct types and share auxiliary flow with ordinary paragraphs
(Zotero 10.0.11, resource/document-worker/worker.js:156426–156477).
Zotero removes auxiliary flow on raster text pages (148658–148674).
Its numbered caption index supplies reference targets, including the
target of an ordinary sentence about the figure (150687–150727).

For raster figures, require an auxiliary image with a valid, non-degraded page and bounds.
Reserve page-sized images for ordinary Reading. Associate a native
caption, or an explicitly labeled auxiliary title, with one adjacent
image when their page and geometry agree. Preserve competing owners,
references and unresolved spans. An explicitly labeled auxiliary note
immediately below the image or its caption can join it. Type and flow
alone would silence unrelated prose. The beta uses local English and
Chinese label forms and conservative distances measured in PDF points.
A separated legend with insufficient source evidence can remain audible.

A vector chart can have native text for every axis label and no image
block. For this case require a reciprocal prose reference to the
numbered title and a panel key below the plot naming a letter range.
Every letter needs its own styled source glyph and an adjacent heading.
Require short labels repeated across horizontally separated panels and
an aligned series for unique category names. Validate the native
horizontal text runs against the source glyphs and their block bounds
(resource/reader/reader.js:61827–61910). Reject competing content in the
same rectangle even when Zotero places it elsewhere in reading order.
A caption with auxiliary flow alone leaves the reading intact.

Native start lookup compares Segment ends
(resource/reader/reader.js:71375–71391, 84190–84220). A paragraph
continuing on another page can reach past a figure in source order.
For a confirmed figure block with a single retained destination, resolve
the selected or visible block directly when an earlier retained
Segment's end overlaps it. Mixed blocks keep native lookup.

EPUB processor 2 can separate the image, caption and note into sibling
blocks. Use their selector paths in the original spine documents. A
figure group needs a visual element outside table, code and math
content. Standalone images can supply only a block path. An external
description needs a dedicated reference. Incomplete chapters or shared
references leave its text available. The flattened rendered image label
does not establish ownership (see [ADR 0027](0027-epub-footnote-markers-and-text.md)).

Preserve the native source list for start and Jump, then compact the
published list once, as in [ADR 0033](0033-epub-tables.md). For mixed
EPUB text, intersect selector lengths with the native chain mappings.
Publish pieces only if the normalized text matches and every piece's
source position maps back to its original boundaries. The retained
suffix continues the sentence for Skip, pauses and remaining time.
Keeping the skipped piece for lookup lets a Jump inside it reach the
suffix. Filtering transport text alone would leave the wrong start and
Highlight. The native mapper and list are in resource/reader/reader.js
at 62552–62597, 71266–71322 and 84134–84143.

The two switches are independent, default-off, guarded by format, and
travel with ordinary settings. The Engine, Prefetch and Handoff receive
the retained list. The shared document structure stays available to
Reading Mode. See the [fixture measurements](../../notes/NOTES_2026-12-24.md).
