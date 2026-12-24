[Checklist index](../README.md) · [Scripts](../scripts/fish-language-hints/README.md)

## 3h. Fish cloud short-text language hints (issue #98)

**Verified mechanisms on 1.12.6-beta2.** See the
run report (2026-09-13, 1.12.6-beta2 language-hints) and
retained scripts (2026-09-13, 1.12.6-beta2 language-hints). Listening and
moving highlights remain human checks. Initial user-popup visibility was
not captured, so exact visibility restoration is unproven. Fish Speech
Local was not live-tested; its repair and language policy are deferred to #99.

For the Zotero parts of items 1 and 3, use the [baseline](../baseline.md)
and a disposable EPUB/PDF fixture. The angle-brackets EPUB can host direct
interface probes. Identify whether each capture came from a real segment
during playback or a direct call. Mute before playback, record preferences
and isolate WebDAV. Drive only the fixture and finish with item 7.

1. **Locale reaches the sandbox (Zotero).** Capture the actual Fish
   voice's locale during fixture playback and a prepared voice switch.
   Check the outgoing request body and the `fish: language hint` debug
   marker. Expect `[Speak in American English]` for en-US and
   `[Speak in British English]` for en-GB. A supplied locale in a direct
   call cannot establish which locale the player passed. The historical
   run captured a natural player request but did not drive the switch.
2. **Threshold (local).** Use `test/core/fish-language-hint.test.ts` for
   single words, exactly four words, non-English locales and unspaced
   Chinese with Intl.Segmenter. Use `test/read-aloud/fish-language-hint.test.ts`
   for the actual request body at the mocked transport. With stripping on,
   `< 100 exp>` gives `[Speak in American English] 100 exp` and
   `< 2/50 HP >` gives `[Speak in American English] 2/50 HP ` (three
   word-like segments). Four words receive no cue and empty brackets make
   no request. Other-language pronunciation belongs to item 6.
3. **Offsets (local and Zotero).** In
   `test/read-aloud/fish-language-hint.test.ts`, repeat a bracketed stat
   request and compare fresh and cached ranges against the original words.
   In the real Fish capture, verify the returned audio times and word
   ranges describe those words with no cue displacement, trimming or
   estimation. Compare the fixture's text and source position before and
   after the request.
4. **Cache and prefetch (local).** In
   `test/read-aloud/fish-language-hint.test.ts`, repeat the request with
   one voice ID. Identical requests reuse or coalesce into one fetch.
   Uncued, en-US and en-GB requests have separate cache entries. Prefetch
   uses the playback request with the voice's locale (#166).
5. **Excluded paths (local).** Use `test/core/fish-language-hint.test.ts`
   for missing, invalid, unknown and multilingual locales.
   `test/read-aloud/fish-language-hint.test.ts` checks the outgoing text
   for those locales, samples and four-word sentences. It also exercises
   the native interface and the Fish Speech, Compatible, Azure and Local
   Provider paths with test doubles. They receive no cloud cue.
6. **Listening and moving highlights (human).** The owner confirmed both
   cloud examples correct with the cue and incorrect without it. Listen
   to the fixture for a spoken cue, changed content or a pronunciation
   error, and watch whether the highlight follows the words. Record these
   observations separately from item 3's transport and timing evidence.
7. **Restoration (Zotero runs only).** Follow [cleanup](../cleanup.md).
   Compare tabs, player visibility, pause/position/voice, preferences and
   user-value flags, debug storage and temporary hooks with the baseline.
   Remove fixture items and position records. Restore volume before
   enabling automatic sync/backup. Record build hash and errors.
