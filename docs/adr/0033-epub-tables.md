---
status: accepted
date: 2026-12-17
issue: 308
---

# Resolve EPUB table membership through the source block path

*See the [listening choices](../design/0033-epub-tables.md).*

Zotero 10.0.11 wraps inline EPUB cell text in paragraphs under
`tablecell`, `tablerow` and `table` blocks
(`resource/document-worker/worker.js:165152–165230`). The
[PDF test](0032-pdf-tables.md) on the immediate source block misses
those paragraphs. The reader supplies the block and its full path
for each contributing span
(`resource/reader/reader.js:71266–71272,71395–71424,71723–71741`).

With **Skip EPUB tables (beta)** enabled, omit a Segment only when
every span resolves to its source block through a table, including a
table block that holds text directly. Keep mixed, missing and stale
sources. Honor the same boundary for layout tables. An
[offline replay](../../notes/NOTES_2026-12-17.md) put a presentation
table in the same structure as data cells. Filtering on header flags
would retain unmarked data tables. Guessing from CSS or numbers would
take on [Document analysis](0003-built-to-the-owners-preference-moving-off-read-aloud.md).

Give [EPUB footnotes](0027-epub-footnote-markers-and-text.md) the
same omission set before long Segments are divided. Count overlapping
omissions once, with the table. Preserve Zotero's source list for
start and Jump lookup and publish the retained list once. This keeps
a start in a table followed by a skipped note on the next readable
Segment and leaves the shared document structure intact.
