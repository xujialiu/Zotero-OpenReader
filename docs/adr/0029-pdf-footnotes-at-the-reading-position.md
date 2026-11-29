---
status: accepted
date: 2026-11-29
issue: 268
---

# Prioritize PDF footnote checks at the reading position

*See the [listening choices](../design/0029-pdf-footnotes-at-the-reading-position.md).*

Resolve Zotero's requested start once and prioritize every page spanned
by the first Segment. After the local check, apply the evidence available
under [ADR 0028](0028-pdf-footnote-evidence.md) and allow playback.
Check remaining pages in the background, with the upcoming Segments
first. A Jump gives the new target priority. Prefetch uses locally
checked Segments and honors confirmed omissions before synthesis.

A link found later can identify text on a page already checked. Finish
the sentence already playing. Use the new evidence for subsequent
playback, including a return to that Position. A prefetched clip whose
speech text has changed must be reconsidered before it plays.

Zotero 10.0.9 prepares the document's Segment collection and consumes
the start Position before publishing the list
(`resource/reader/reader.js:84134–84164`). The Engine keys active
audio, pending requests and Skip targets by index. The implementation
plan keeps those indices stable and records omissions against the source
Segments as pages finish. Repeatedly compacting the published list would
change the meaning of an index held by an outstanding request.

Waiting for a complete index would simplify filtering and catch more
incoming links on a first visit. In a 756-page PDF, a single page's
evidence took 43–49 ms to retrieve and a whole-document pass took
772–782 ms. Both figures exclude Segment mapping and audio startup.
[Offline measurements](../../notes/NOTES_2026-11-29.md#pdfjs-can-inspect-the-page-where-reading-starts-2026-11-29-1555-issue-268).
