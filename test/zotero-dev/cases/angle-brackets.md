[Checklist index](../README.md) · [Scripts](../scripts/angle-brackets/README.md)

## 3g. Enclosing brackets (issues #94, #96, #101, #127, #189)

Run the named local tests for the corresponding items. For a Zotero
observation, run the [baseline](../baseline.md) and use a temporary
standalone import of `test/fixtures/angle-brackets/angle-brackets.epub`
(regenerate with its `build.py`). Drive only the fixture. Follow the
baseline's WebDAV isolation and the [cleanup](../cleanup.md) rules.

1. **Default and UI (local and Zotero).** Locally, use
   `test/ui/bracket-rows.test.ts` for the checkbox and pair input, and
   `test/core/settings-backup.test.ts` for the default, backup round trip
   and sync membership of `readAloud.stripAngleBrackets`. In the installed
   Reading pane, check that `ztts-strip-angle-brackets` is unbound, checked
   by default, and shows the locked `<> []` list. Inspect the label and
   help for outside punctuation and stopping/reopening Read Aloud. Check the
   English and Chinese locale files locally and inspect the current live
   locale in Zotero.
2. **Outgoing speech (local and Zotero).** Use
   `test/read-aloud/angle-brackets.test.ts` for bracket removal, outside
   punctuation, comparisons and unmatched brackets. In Zotero capture the
   fixture's actual outgoing request and compare the segment text and
   source positions to the baseline. Expect `Hello world.` for
   `<Hello world>.` and `“The quick brown fox jumps over the lazy dog!”`
   for the bracketed fox sentence. A debug line alone cannot prove
   transport. Compare a short Fish cloud request's locale cue separately
   from its cleaned text ([3h](fish-language-hints.md)).
3. **Word coordinates and cache (local and Zotero).** Use
   `test/read-aloud/angle-brackets.test.ts` for fresh, cached and
   concurrent results. Ranges map once to each caller's original words,
   and cached timestamps stay in speech-text coordinates. Check a real
   Provider's word ranges in the item 2 or 10 capture. Prefetch uses the
   playback request (#166).
4. **Session setting (local and Zotero).** Use the #189 session test in
   `test/read-aloud/bracket-pairs.test.ts`. In the installed reader, play
   the fixture and pause. Check `diagnostics.textSettings()` for
   `patched: true` and both `configured` and `effective` true. Turn the
   setting off. Only `configured` changes and a fresh request still loses
   the pair. Stop and reopen **in the same tab**. Now `effective` is false
   and the original pair reaches synthesis. Enable and reopen again to
   recover stripping and aligned ranges. From #146 until #189 the first
   session's effective value persisted in that tab.
5. **Empty pair (local and Zotero).** With `<>`,
   `test/read-aloud/angle-brackets.test.ts` checks for a short silent WAV
   and zero Provider calls. In Zotero check whether the fixture produces
   that segment and playback continues into the next sentence. If the
   segmenter drops it or the audio clock stalls, record the observed limit.
6. **Native voices (local).** In `test/read-aloud/angle-brackets.test.ts`,
   the Standard/Premium stub receives copied segment metadata and prepared
   text. Check mapped ranges, sample passthrough, errors and `noStore`.
7. **Cleanup (Zotero runs only).** Run this item last, after all selected
   fixture observations, including items 9 and 10. Restore every probe, preference and
   debug-store flag, close and erase the fixture, remove its position
   record, and compare tabs and settings with the baseline. Restore
   reading memory last among the affected reading preferences. Report
   any mismatch.
8. **Multiple groups (#96, local).** Use
   `test/read-aloud/angle-brackets.test.ts` for
   `<Log in> <Register> <Play as guest>` → `Log in Register Play as guest`,
   all six original word ranges, cache reuse and native metadata. Use
   item 4 for live opt-out and item 2 for real fixture source positions.
   Check the #127 examples in the angle-brackets and bracket-pairs tests:
   `“<A>”, <B>!` → `“A”, B!`, `<<A>> <B>` → `A B`, `<A> <B` → `A <B`,
   `<A>> <B>` → `A> B`, `<A> and <B>` → `A and B`, and unchanged
   `a < b > c`. #127 changed every expectation here but the first and last.
9. **Configurable pairs (#101, local and Zotero).** Use
   `test/ui/bracket-rows.test.ts` and `test/read-aloud/bracket-pairs.test.ts`
   for validation, Cancel, Use defaults, external writes, list backup
   and session snapshots. Check empty input, `<`, `aa`, `**`, duplicate
   `<> <>`, and a valid list such as `<> [] () 【】`. Check custom ranges
   and cached results locally. With the corresponding list,
   `<Hello> [World]` and `【Hello】 (World)` give `Hello World`. Mixed
   `<[Hello]> [<World>]` gives `Hello World`, crossing `<[Hello>]` gives
   `Hello`, and empty pairs skip synthesis. In the installed pane inspect
   the row and localized dialog labels. Cancel keeps the draft and switch
   off, Use defaults enables and locks `<> []`, and backup refresh updates
   both controls. In the paused fixture check that editing changes only
   `configuredPairs` until reopening updates `effectivePairs`. Capture a
   custom-list request and original word ranges there. Restore the list
   and its user-value flag.
10. **Brackets inside a sentence (#127, local, Zotero and human).**
    `test/read-aloud/bracket-pairs.test.ts` covers sentence cleaning,
    math signs, original offsets and cache reuse. Check the built bundle
    locally for `function isMathSign`. In Zotero use the last
    four fixture paragraphs and the free Fish cloud model. Check the
    actual outgoing requests, real ranges and unchanged source positions:
    - `He cast [Fireball] at the wolf.` → `He cast Fireball at the wolf.`.
      Expect `Fireball` at [9,17] with `end > start`. Each range slices
      original words without brackets. Fish merged `the wolf` on 2026-09-22. Debug:
      `bracket pairs: removed 2 bracket code unit(s) from 31 chars`.
    - `[Level Up] You gained 100 exp.` → `Level Up You gained 100 exp.`.
      Expect `Level` at [1,6] and `Up` at [7,9].
    - `You gained < 100 exp> today.` → `You gained  100 exp today.`
      (two spaces).
    - `If x < 5 and y > 3, stop.` reaches Fish as written with no
      `bracket pairs:` debug line.

    With stripping off after the same-tab reopen in item 4, expect the
    original text. Human checks cover hearing Fireball and Level Up,
    natural speech and the moving highlight's timing.

Local edge cases also cover nested and crossing pairs, math signs
(`p<0.05 and BMI>30`, `x <= 5 and y >= 3`, `A <-> B`,
`<Warning: HP < 10%>`, `List<String>`), punctuation, fullwidth brackets
and UTF-16 position mapping.

## Retained run

The 1.12.5-beta4 run verified item 8 through the fixture reader's
direct remote interface, including all six real Kokoro word ranges,
cached and prefetched audio, native metadata/ranges through a restored
stub, session opt-out, and multiple empty groups without synthesis.
The existing fixture does not contain the exact multi-group source;
its seven real segments separately verified source-position preservation.

1.12.5-beta4 evidence (2026-09-13, 1.12.5-beta4) and
multiple-group scripts (2026-09-13, 1.12.5-beta4)
cover issue #96. User preferences, readers and position storage were restored.
The AudioContext remained suspended, so continuous playback and moving
highlights remain unverified; Chinese live locale rendering was not tested.

1.12.4-beta2 evidence (2026-09-13, 1.12.4-beta2) and
recorded scripts (2026-09-13, 1.12.4-beta2): request preparation,
coordinate mapping, cache/prefetch and session behavior passed. Continuous
playback was not testable with the suspended AudioContext; native transport
was stubbed and Chinese locale rendering was not exercised live.


1.12.6-beta3 evidence (2026-09-13, 1.12.6-beta3) and
configurable-pair scripts (2026-09-13, 1.12.6-beta3) cover #101:
the unbound checkbox, input locks, validation/recovery, external refresh,
activation snapshots for both settings, real Fish requests and word ranges,
cache/prefetch, mixed/malformed groups, and empty-pair silence. Native
metadata, ranges, sample and errors passed through a restored transport stub.
Exact example strings were supplied through the fixture reader's remote
interface; they are not evidence of the fixture's sentence segmentation.
Continuous playback, listening and moving highlights remain unverified.
