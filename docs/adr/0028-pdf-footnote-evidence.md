---
status: accepted
date: 2026-11-29
issue: 268
---

# Evaluate PDF footnote markers and note bodies independently

*See the [listening choices](../design/0028-pdf-footnote-evidence.md).*

The two default-off PDF switches act on different evidence. A surviving
Footnote marker qualifies when an unambiguous source range identifies
it as a footnote reference. A recognized footnote-specific link name is
sufficient when the source glyphs map uniquely, even if the destination
is missing. A generic reference, a superscript or a printed number alone
leaves the text eligible for ordinary reading.

Omit a Footnote body only when explicit note semantics or a resolved
footnote link identifies it **and** its full text range can be
established. A destination point identifies a location. Extending it
across a column or page requires evidence for the continuation. An
unresolved target gives no such evidence. The first beta leaves
ambiguous passages to Zotero's ordinary reading order (ADR 0003).

In Zotero 10.0.9 the PDF reader resolves named destinations at
`resource/reader/reader.js:79457–79476`. In the proceedings edition of
*Attention Is All You Need*, both numbered source links survived but
neither destination resolved. In the arXiv edition both resolved, while
one packed source ref pointed back to its own paragraph. The PDF.js
structure serializer at `resource/reader/pdf/build/pdf.worker.mjs:39712`
also omitted a tagged control's explicit reference target. Inferring
the target from every ref, or classifying all auxiliary blocks as notes,
would reach ordinary prose, equations and tables.
[Measured examples](../../notes/NOTES_2026-11-29.md#two-editions-of-a-pdf-expose-different-footnote-evidence-2026-11-29-1456-issue-268).
