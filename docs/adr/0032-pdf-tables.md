---
status: accepted
date: 2026-12-17
issue: 307
---

# Use source evidence to skip PDF tables and their labels

*See the [listening choices](../design/0032-pdf-tables.md).*

## Source membership

The initial beta in #307 omitted only Segments whose spans all belonged
to native table blocks. That retained every separate caption and note.
On 2026-12-24, [#409](https://github.com/xujialiu/Zotero-OpenReader/issues/409)
extended the same PDF switch to identifiable PDF table labels. The
[EPUB decision](0033-epub-tables.md) still uses cell membership.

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

## Detached PDF table labels

In Zotero 10.0.11 the worker recognizes numbered table references by
looking up caption blocks. A continuation can link back to the first
caption for the number. An ordinary reference can point there too
(`resource/document-worker/worker.js:150490–150540,150687–150728`).
Use the caption as the candidate. Keep the referring passage.

Test only the immediate neighbors of a recognized table in the source
structure. Require overlapping horizontal bounds on the same page and
a gap of at most two label heights, capped at 24 PDF points. These
bounds constrain a candidate already identified by its content and
role. They cannot identify a table or a label by themselves.

- A numbered caption such as “Table 2: Accuracy” or “表 2. 各模型准确率”
  qualifies. An explicit continuation such as “续表 2” or “表２（續）”
  can also qualify. Normalize full-width punctuation and digits for
  matching. Keep a reference such as “表2显示…” even in a caption block.
- Match the entire detached heading to the numbered table's first
  horizontal text run. Confirm that the next run begins below it, even
  when a font change puts the rows in a separate text node. Zotero maps
  non-whitespace characters to advances in these runs
  (`resource/reader/reader.js:61848–61914,61944–61974`).
- Use a continuation's source link when present. The installed worker
  does not index the Chinese table labels. For an unlinked numbered
  Chinese continuation, require the immediately preceding table
  fragment on the preceding page to have the same established number.
  The continuation, exact repeated heading and new rows must be
  consecutive sources. A stale or conflicting link fails the check.
- Immediately below the rows, an auxiliary paragraph or caption can say
  “Table note:” or “表注：”. A generic “Note:” or “注：” needs a subject
  that names a heading word and a supported definition or unit phrase,
  as in “注：延迟以毫秒计”. Keep linked note destinations, paragraph
  continuations and notes that do not occupy the entire Segment.
- With the source structure available, each span's top-level source
  path must still resolve to that same block. Retain mixed and
  unresolved Segments.

The [two fixture layouts](../../notes/NOTES_2026-12-24.md) distinguish
a detached repeated heading from an ordinary sentence with the same
caption role. Neither cell boundaries nor a unique note owner survive
in the worker's flat table text. A single word, a superscript, proximity
or auxiliary flow alone would also match ordinary prose. Unnumbered
titles, other languages, unmarked notes and complex header layouts
can remain audible. Even the conjunction of cues cannot recover a
publisher's intent when two passages have identical evidence.
