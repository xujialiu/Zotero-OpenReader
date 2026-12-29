[Checklist index](../README.md) · [Scripts](../scripts/prefetch-cache/README.md)

## Prefetch and cache (issue #166)

Item 3.8 of the checklist under its original number, rewritten for issue
#166; items 1–8 are #166's. Since #166 the only prefetch is the Engine's
(ADR 0013): for every voice, the sentences after the one that started, as
many as *Prefetch … sentences ahead* says, with at most *Send … requests
at once* open. `JSON.parse(Zotero.ZoteroTTS.diagnostics.engine())`, per
reader: `session.prefetch` — `from`, `sentences`, `requests` and `order`
of the last start, `open` now, `peak` the most open at once since the
tab's session began — and `session.store.signal`. The plugin's warm chain
is gone, and with it every `prefetch: <provider>: …` debug line: a build
that still logs one is not this build.

The #166 script kit was verified with the original defaults of 5 and 2.
For the current defaults, use the expected values below. Item 2 changes
the window from 10 to 8 so the pane edit still changes playback.

**State**: `readAloud.prefetchCustom`, `readAloud.prefetchSentences`,
`readAloud.prefetchRequests`, `cacheAudio`, and for item 8 the old
`prefetch` and `prefetchEnabled` (snapshot with user-value status,
restore); the fixture items. **Budget**: Kokoro (local, unmetered) for
the original items except 6. Item 12 uses only a synthetic client.
Item 6 reads a few sentences on Zotero Standard
only if the account has time to spare, else NOT TESTABLE.

### 3.8

8. **Prefetch and cache.** At the defaults (Custom prefetch on, 10 ahead,
   3 at once) on a fixture not cached yet: after a sentence starts,
   `session.prefetch` reads `sentences: 10, requests: 3`, `order` holds
   exactly the 10 indices `from` … `from + 9` (fewer only at the
   document's end), and `peak` ≤ 3. After the first pass, a replayed
   segment logs `(cached)`. A skip back is answered by the Engine's
   decoded clips (`store.clips`) before the plugin's cache — not a check.

### 1

1. **The reach is the number.** Custom prefetch at 8 ahead, 3 at once:
   play a few sentences. At each start `order` has 8 indices from `from`,
   `peak` ≤ 3, and no provider request reaches past `position + 8` (the
   synthesis lines in the debug store against `session.position`).

### 2

2. **A change applies from the next sentence.** While reading at 10 and 3,
   set *Prefetch … sentences ahead* to 8 in the pane. At the next
   sentence's start `session.prefetch.sentences` is 8 and `order` has 8
   indices, with no stop and no restart (`stats.started` unchanged).

### 3

3. **Custom prefetch off uses the defaults.** With 12 and 4 set, turn the
   switch off: the two fields show 10 and 3, disabled, and the next start
   reads `sentences: 10, requests: 3`; the prefs still hold 12 and 4. On
   again: the fields show 12 and 4, enabled, and the next start uses them.
   An entry of 50 in the sentences field is kept as 20, and 0 in the
   requests field as 1, the field showing what was kept.

### 4

4. **One request at once.** At 6 ahead and 1 at once on a fixture not
   cached: `peak` stays 1 through several sentences, and the provider
   never has two prefetch requests open (beside the one playback waits
   for after a skip, which is allowed).

### 5

5. **The new voice keeps the reach (issue #162).** Reading at 6 and 2,
   switch the voice with *Next voice* (`Shift+.`). Once the new voice
   plays (`diagnostics.voiceSwitch()` `stage: committed`),
   `session.store.signal` is `false`, `session.voice` is the new id, and
   the next start's `order` has 6 indices, asked for in the new voice.

### 6

6. **A Zotero voice follows the numbers.** On a Zotero Standard voice at
   4 ahead and 1 at once: the next start reads `sentences: 4,
   requests: 1`, `order` has 4 indices, `peak` 1.

### 7

7. **The cache stands on its own.** *Cache synthesized audio* is enabled
   whatever Custom prefetch is. Turned off, reading on still fills
   `order` at each start, and on Kokoro the reading does not wait at the
   sentences prefetched (`notices.shown` flat after the first sentence).

### 8

8. **The old pair is never read.** Set by hand `zotero-tts.prefetch` to 9
   and `zotero-tts.prefetchEnabled` to false, and clear the three new
   prefs: the pane shows Custom prefetch on with 10 and 3, and the next
   start reads `sentences: 10, requests: 3`. Clear the two old prefs after.

**Only a human can judge** whether the two rows sit under the switch,
aligned with its label, in both locales.

### 9

9. **Changing another provider preserves audio (#274).** With a local
   speech stub and the cache on, request the same sentence twice.
   Change the disabled Fish Speech server address and request it again.
   Expect one synthesis request in total. Change the active provider's
   model and repeat. Expect a second request. Repeat in the voice
   browser with a newly opened pane and count sample requests separately.
   Restore both configurations and the cache switch.

### 10

10. **The second sentence gets a head start (#286).** In a disposable
    profile, use a fixture with distinct sentences, cache off, volume zero
    and a loopback Provider that timestamps requests and responses. Hold
    the first response for at least 600 ms. Start at a selected sentence
    with Shift+Space. At two requests at once, expect the selected
    sentence first and its successor roughly 50 ms later, before the first
    response. No third request should precede first playback. The startup
    Prefetch diagnostic has `startup: true` and one index. Release the
    first response and verify the normal window and no duplicate request
    for the second sentence. Repeat with one request at once and expect
    the second request only after the first response. With a fast first
    response the full window opens at playback. The main session checks
    Stop before the 50 ms timer fires in `test/core/engine/session.test.ts`. Its virtual
    clock verifies that no startup request follows.

### 11

11. **Two readers request the same sentence (#302).** Use two disposable
    reader tabs, one muted loopback Provider, the same Model and voice,
    and the audio cache on. Start A and hold its response for a known
    sentence at the server. In B press Play on the same sentence. Release
    the response. Expect one speech POST for the target, A paused and B
    playing. Repeat with A prefetching the target. In the completed-audio
    control, let A receive the response before starting B. Expect one
    target POST again. Record the request counts and both Player states.
    Restore the Provider, cache and fixture state after the run.

### Local Prefetch requests (issues #320, #321, #374, #377)

The main session uses `test/core/engine/reading-requests.test.ts` to
hold preparation and replies. Stop prevents a later submission, and an
unrelated Replacement leaves one native request for the same speech.
After Handoff, the Engine shares identical pending speech and counts it
toward Requests at once. Item 11 covers the separate installed behavior
of two reader tabs sharing one request as the active Player changes.

### 12 — Finish another tab's pending Zotero Premium request (#439)

Run [baseline 0](../baseline.md) in a fresh, offline READY profile,
volume zero, WebDAV folder off. **Use a synthetic client only.** Before
opening either reader, block outbound traffic and replace
`Zotero.Sync.Runner.getAPIClient` with a fixture client for all calls.
Simulate signed-in reader state. Supply a format 2 Premium catalog
and positive Credits through `getReadAloudVoices` and
`getReadAloudCreditsRemaining`. Reject samples and unknown calls.
Never sign in, call the original client or use a live voice. If any
path can escape, stop before Play and report NOT TESTABLE.

- Reuse the two-tab observations in `readers.js` and `pending.js`, and
  only the WAV and timestamp construction from
  `replacements/17-item9-zotero-voice.js`. Leave Zotero's native
  interface and Blob transfer intact. Use a fresh synthetic voice ID,
  one Language and cache version, and silent `noStore` replies.
  Require a live hidden chrome window and account observer. Use
  `test/index.test.ts` for the shared target and account control.
- Use two generated PDFs with the same synthetic voice. Start A on a
  long first clip. Hold Prefetch of the next paragraph's sentence
  `interleukin helps.` at the fixture client's `getReadAloudAudio`.
  In B start at `IL helps.` with a Document
  replacement of `IL` by `interleukin`. Confirm both readers requested
  the same prepared text. Record A paused and B waiting on the target
  (`session.waitingIndex`). Expect **one** client call for that text.
- Close A's tab through Zotero while B waits. Release a three-second
  WAV Blob with the first word timed for one second over `[0,11)`.
  Expect still one call. In B, `diagnostics.engine()` shows playback
  on the target with `playbackTime` increasing over 500 ms. The first
  `activeTimestamp` covers `[0,2)` in B. Expect no decode error, retry
  or dead wrapper. The real iframe closure is essential.
- Repeat cold with fresh readers. While A's request is held, deliver
  `Zotero.Notifier.trigger('modify', 'api-key', [])` before starting B.
  Keep both readers synthetically signed in. Expect **two** target
  calls before either reply. Release B's distinct clip first.
  B must play it while A's reply is still held. Cancellation, timeout
  and replay are local in `test/read-aloud/voice-recovery.test.ts`.

In all exits settle held replies under interception, stop both Players
and finish [3.26](playback.md). Clear fixture tombstones. Restore
client and guards by identity, tier switches, fixture voices and
Replacements, then prefs and flags (memory last). Verify zero outbound
calls, no fixture rows or pending requests and [cleanup 7](../cleanup.md).

### Local recovery of a cached Zotero sentence (#556)

In `test/read-aloud/native-retry.test.ts`, two readers share a simulated
native cache. The original reply at version `7` is corrupt. Retry fetches
`7-retry-1` and the next reader gets the repaired speech with no third
cache miss. A different account gets the original version. A `noStore`
reply never advances the shared version.
`test/read-aloud/voice-recovery.test.ts` covers the reader-local fallback.
Item 12 uses pending `noStore` replies.
Neither it nor a loopback Provider establishes how long Zotero retains
completed speech after closing a tab. Report that limit when testing
with local Providers.
