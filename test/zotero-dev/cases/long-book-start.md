[Checklist index](../case-index.md) · [Kit](../scripts/long-book-start/README.md)

## Starting and reopening a long book

Run [baseline 0](../baseline.md) on an empty, signed-out disposable
instance. Use each supported major version separately. Keep WebDAV
off, the plugin muted and speech local to an intercepted test
Provider with synthetic audio. Use only imported fixtures. The run
may change their views, selections, Player state, Document voices,
Positions, skip settings and the isolated test voice configuration.
Record and restore all of these, including preference user flags.
Restore temporary hooks even when a check fails.

### 1. Cold preparation

Use a reader of each format with prepared synthetic Document analysis
and the installed mapper. Use the inputs in
[#666](https://github.com/xujialiu/Zotero-OpenReader/issues/666)
with a resolved language and sentence granularity. The two PDF lists
have 96,000 and 50,000 Segments. The EPUB has 50,000. Record an
independent timer heartbeat across the real request, publication and
first view update. Include the final interval. Record maximum gap,
elapsed time to publication, starting index and mapper calls separately.
Exclude fixture generation and the initial document load.

Expect `diagnostics.segmentPreparation()` to report `batched` and
`lazy`, a positive yield count, no fallback, and no pending work at
completion. Expect one publication, the intended sentence and matching
word and paragraph spans. Check that the reader can use the returned
objects and source registry. The timer must run during preparation.
Investigate gaps above 100 ms and report the largest gap even on a
passing run. A sustained freeze or eager mapping of the book fails.
Keep controlled publication timings separate from actual playback.

### 2. Reopening and navigation

Close the Player and choose a different start late in the same book.
Expect `cache`, a higher reuse count and the new Segment. Verify
that the PDF Jump target on a distant page and in a second pane
resolves to the right paragraph without mapping the book. Check a
real EPUB block and its Highlight. Change a skip choice between
starts and verify a fresh list. With PDF note checks enabled, verify
that binding the list leaves distant geometry deferred.

On a separate PDF reader, time a fresh 50,000-Segment structure
through the real Engine with both PDF repairs enabled. Include
the first load in the heartbeat. Compare with the first load timed
separately on fresh data. Confirm the captured choices and repair
timestamp in `diagnostics.skippedLines()`. The first load should let
a timer run before its scan ends. Check the first submitted sentence,
positive audio clock and successful page checks. Mapper calls through
first playback should remain near the start. Confirm a known skipped
line and split paragraph are still repaired on an input with those
defects. Two callers loading the same structure must see the same
completed links. Restore any synthetic structure and hooks.

### 3. Stop and a fresh start

Stop during a yielded preparation. Expect no publication or speech
from the stopped job. Start at another Position and verify exactly
one active reading there. Check that closing a pending fixture tab
leaves no dead-object error or late request.

### 4. Playback

Use an actual long fixture, such as the 400-paragraph scrolling EPUB.
Start through the Player with a known target and local audio. Confirm
the batched path, first submitted text, moving Engine audio clock,
Highlight and a subsequent Skip. Record first request and playback
times separately. Check that the estimate can progress beyond
Estimating when enough representative clips are available. Include
a short native-path control. Listening quality remains a human check.

### 5. Upgrade

With a prepared book paused, reinstall the same candidate in place.
Confirm the installation and isolation gates again. The paused
Position must survive, with usable source positions and navigation.
No speech starts during the upgrade. Check for sandbox errors.

Finish with [3.26](playback.md#326) and [cleanup](../cleanup.md).
The host tests in `test/read-aloud/segment-startup*.test.ts`,
`batched-segmentation.test.ts`, `lazy-source-positions.test.ts` and
the Engine estimate tests cover cancellation boundaries, omission
indices, paragraph chains and measurement order independently.
