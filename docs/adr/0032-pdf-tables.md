---
status: accepted
date: 2026-12-17
issue: 307
---

# Use Zotero's table blocks as the boundary for PDF reading

*See the [listening choices](../design/0032-pdf-tables.md).*

With **Skip PDF tables (beta)** enabled, omit a PDF Segment only when
its source spans are present and all belong to table blocks. Keep a
Segment with mixed or unresolved sources. A separate caption, note or
reference retains its ordinary reading behavior. A caption inside a
table block shares the table's fate, even when it forms its own Segment.

Zotero 10.0.10 emits a table as text nodes under one block. It can emit
a caption separately (`resource/document-worker/worker.js:156002–156009,
156454–156474`). In an [offline replay](../../notes/NOTES_2026-12-17.md)
the same block included a complete caption in one layout and a trailing
note in another. Auxiliary flow also occurred on ordinary prose.
Classifying by flow would lose that prose. Recovering cell boundaries
or inferring tables from spacing would give the plugin part of
[Document analysis](0003-built-to-the-owners-preference-moving-off-read-aloud.md).

The reader exposes each Segment's source blocks before it resolves the
requested start (`resource/reader/reader.js:71266–71272,71723–71741,
84121–84143`). Preserve that lookup, including for a Jump into an omitted
table. Apply the known omissions once when publishing the reading list,
as for [EPUB notes](0027-epub-footnote-markers-and-text.md). The Engine
then sees only retained Segments for navigation, Prefetch, Handoff and
time estimates. Silence in place of table content would leave a stop at
every omitted Segment.

[PDF footnotes](0029-pdf-footnotes-at-the-reading-position.md) can
require a later page to identify an earlier note. Table membership is
already available at the start. Keep the published list stable during
those later checks and leave the shared document structure intact.
