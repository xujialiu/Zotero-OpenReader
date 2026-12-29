# Highlight while waiting for audio (#408)

[Case index](../case-index.md) · [Baseline](../baseline.md) ·
[Cleanup](../cleanup.md) · [Script kit](../scripts/waiting-highlight/README.md)

Item 3 has its own setup below. The delayed server and three formats
apply to items 1 and 2.

Use the assigned disposable instance. Take baseline section 0, confirm
WebDAV is off before and after installation, and record the installed
bundle hash. Snapshot the settings and their user-value flags before
changing them. Use fresh fixture attachments, the fixture Voice, muted
plugin output, Custom prefetch at three sentences and one request at a
time, a one-second sentence pause and a distinct
sentence color and opacity. Enable Word only. Close the other Players.

Use the [loopback Kokoro fixture](../scripts/engine/238-05-fake-kokoro-server.mjs).
In a scratch copy, delay sending each POST response by three seconds
(the two successful synthesis returns in its request handler). Let the
voice list return immediately. Set the Kokoro address to that server,
clear any extra headers and select its advertised `local::af_fake`
before Play. Use fresh text for each slow request. Leave real voice
services off. The response contains silence and controlled word times.

## 1. Real page marks and the saved Position

Repeat with `fixture-a.pdf`, `return-key/return-key.epub` and
`return-key/return-key.html` from `test/fixtures/`. Import the HTML as a
web snapshot. Select a sentence distinct from the saved starting place
and start Reading from that selection. Capture the previous native
`savedPosition`, the expected sentence text and its source position.

- While the POST is held, the fixture row of `diagnostics.engine()` has
  a numeric `session.waitingIndex` and `playing: false`.
  `diagnostics.highlight()` reports a patched view, `state.waiting: true`,
  sentence granularity, a visible primary and no word position. Check the
  actual PDF highlight rectangles against the Segment's source rectangles.
  On EPUB and snapshot, resolve the primary spotlight using
  `view.toDisplayedRange(view._spotlights.get('ReadAloudActiveSegment'))`.
  Its text should cover the selected sentence. Capture the visible color
  and extent on the page. The native saved Position still equals the
  previous value. Read the manager and the view separately.
- Release the response. With the audio clock running, the first controlled
  word appears in the Word color, `state.waiting` becomes false and the
  rest of the sentence loses the waiting mark. Capture the first word's
  rectangle or range. Choose a short first sentence (one second of fixture
  audio), so its three-second Prefetch response is still pending after the
  one-second gap. During the gap the next sentence has no waiting mark.
  Its mark appears at the end of the gap.
- On a fresh wait, pause before the response, observe the same mark, then
  close the Player. After the response arrives, the primary is empty and
  the fixture has no running source. In a separate wait let the loopback
  server return HTTP 500. The failed Player retains the target mark.
  Restore successful responses before Retry.

## 2. Follow in a split

Split the PDF, enable automatic Follow, then browse in one pane until the
Player shows P. Leave that pane on a reference page. With the other pane
following, Skip to an offscreen sentence while its response is held. Use
the numbered passages in the EPUB for the equivalent DOM check. Record
both scroll offsets or page numbers before Skip and after scrolling
settles. The automatic pane brings the waiting sentence into view using
the configured style. The manual pane keeps its offset and the Player
still shows P. The manager and saved Position now identify the explicit
Skip destination. Repeat a wait in M and record stationary offsets.

The virtual-clock tests in `test/core/engine/playback-transitions.test.ts`
and `reading-requests.test.ts` cover request counts, Prefetch, page
inspection, queued answers, Handoff and exact gap timing. The installed
checks establish reader-compartment object identity, PDF paint, displayed
DOM ranges and physical pane movement. No listening judgment is needed.

Finish with [playback item 3.26](playback.md), close and erase the fixture
attachments, stop the loopback process, restore the settings and verify
the baseline and cleanup, including WebDAV and fixture Position rows.

## 3. Return to a paused tab awaiting its first placement (#604)

Run [baseline 0](../baseline.md) with the muted
[loopback voice](voice-catalog.md#retry-across-readers) and WebDAV off.
Use one automatic pane with sentence centering. Run once on
`fixture-c.pdf` and once on `return-key/return-key.epub` in scrolled
flow. These use different visibility events and scroll surfaces.
Adapt `observe.js` and `sequence.js` for an offscreen interior sentence.

1. Start at the target and hold its audio response. In this fixture
   reader only, defer the first view updates for the target by briefly
   coalescing calls to `_pushReadAloudToViews` from before the start.
   Pause at the held POST and switch to the library tab. Restore the
   method and deliver one current snapshot through it while hidden.
   Bound the hold and restore on every exit. Do not edit snapshots,
   force visibility or use Skip or Return, which request a location.
2. Before returning, require a hidden or suspended view, the target
   `session.waitingIndex` in `diagnostics.engine()`, `state.waiting` in
   `diagnostics.highlight()` and `following`, `paused` and `pending`
   all true in `diagnostics.autoScroll()`. Save the native
   `readAloudState.savedPosition` and `diagnostics.position()` reader's
   `stored` value. A target already placed before hiding cannot test this.
3. Reselect the tab with audio still held. Observe the real PDF viewer
   container or EPUB window. Expect one placement bringing the target
   into view, `pending: false`, the same waiting index and both Positions
   unchanged. Count scroll requests for the target separately from
   animation frames.
   Refocus after settling. The offset stays put and audio stays paused.

Close the Player, settle the held response under interception, remove
hooks and run [3.26](playback.md) and [cleanup 7](../cleanup.md) for
each fixture. Restore flow, Follow, selection, volume and voice settings.
Replacement targets, withdrawal, manual navigation and close are local
in `test/read-aloud/pdf-follow.test.ts` and
`test/read-aloud/dom-follow.test.ts`. Item 2 covers the split separately.
