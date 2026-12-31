---
status: accepted
date: 2026-12-31
issue: 666
---

# Schedule Segmentation in batches and publish one complete list

*See the [product decision](../design/0038-preparing-long-books.md).*

On a [synthetic PDF](../../notes/NOTES_2026-12-31.md) reproducing
[#665](https://github.com/xujialiu/Zotero-OpenReader/issues/665),
Segmentation alone blocked input for seconds. Yielding between whole
passes would leave that stall intact. Deferring source positions alone
would move the cost to the PDF view, which reads every position when
it receives a new list (`resource/reader/reader.js`, Zotero 10.0.11
76487–76492, 76853–76875 and 11.0.1 80866–80871, 81426–81448).

## Who schedules the work

Keep Zotero's Document analysis under
[ADR 0003](0003-built-to-the-owners-preference-moving-off-read-aloud.md).
The native Segmentation utility remains private. When an active manager
needs its initial list for a large document, OpenReader calls the
original `_requestReadAloudSegments` (10.0.11 84121–84144,
11.0.1 89780–89803) on an isolated receiver per batch, with the
resolved language and granularity. This reaches the utility without
consuming the live start or creating a controller per batch. Keep linked
parts together and restore absolute source paths when merging batches.
Long, plain paragraphs can use overlapping excerpts. Where a safe
boundary is unclear, the entire paragraph runs in one native call.

Batch the initial PDF scans for skipped lines and split paragraphs too.
Even with cached Document analysis, [the first load](../../notes/NOTES_2026-12-31.md)
can block input before Segmentation begins. Keep both repairs enabled
by default, in that order, once per structure.

Yield during preparation, including filtering and indexing. Stop, tab
closure and shutdown cancel pending batched work. Coalesce overlapping
requests and recheck the reader, source, voice and settings before
publication. Resolve the current start once against the full source
list. Map omissions to the next retained Segment and prepare its
sentence and paragraph positions. Publish the complete reading list
once. Each `setSegments` rebuilds the controller (10.0.11 82609–82614,
82732 and 11.0.1 86401–86406, 86523–86535). Partial lists would repeatedly
rebind the Engine behind the manager retained by
[ADR 0005](0005-the-engine-sits-behind-read-alouds-manager.md).

## What can wait

Memoize source positions on demand, sharing the paragraph result. Use
page candidates for PDF Jump, saved point recovery and footnote checks,
and block candidates for EPUB Jump. Dividing a long Segment still
requires geometry for each piece. Uncertain mappings can widen a
lookup. Build the estimate and section indexes in batches too.
The Player can show **Estimating…** or a document estimate without a
section while work finishes. Keep the audio requirements and display
rules of [ADR 0010](0010-estimated-remaining-reading-time.md).

Keep one prepared collection per open reader. Reuse requires matching
source and view identities, language, granularity and omission settings.
The voice ID guards pending work but can change between starts. Choose
the start again and clear old PDF footnote evidence on reuse.
The cache costs memory and assumes the same source objects still
describe the same content.

Keep native preparation for small documents, flat or nested.
`smallDocument` requires fewer than 128 top-level items, at most 256
nodes across all levels and at most 32,000 UTF-16 code units of text.
An unresolved language or incompatible reader or collection also
leaves the synchronous work to Zotero. If only on-demand mapping is
unavailable, compute all positions in batches. Native calls can still
block. Yielding adds overhead and gives no bound on time to first audio.

## Which lists need positions at shutdown

On `APP_SHUTDOWN`, remove the hooks without filling in positions or
building a PDF Jump index. The reader is going away. An upgrade can
leave a paused reading session in the same tab under
[ADR 0005](0005-the-engine-sits-behind-read-alouds-manager.md).
The retained list must work after the old plugin's getters disappear.
For an active manager still holding that list, finish the positions
in batches and restore the PDF index for panes still using it. Await
this work before shutdown completes. It can still cover the whole book
and delay an upgrade. The [local replays](../../notes/NOTES_2026-12-31.md)
did not measure that delay in Zotero.
