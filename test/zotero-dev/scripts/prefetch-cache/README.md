| Script | Checks | Expected | Params |
| --- | --- | --- | --- |
| `_shared/positions-gate.js` | Startup and installed hashes before and after each install | READY or candidate hashes, 33/33, v6, folder off | None |
| `12-baseline.js` | Empty disposable profile, HTTP guard, registration watch | Four empty tables, no tabs, explicit volume 0 and WebDAV false | issue 439 |
| `12-bind.js` | After install and gate, protect new sandbox | Hidden window and registered observer, unchanged prefs | None |
| `12-pair.js` | Native Premium transfer and account boundary | One target across tab closure or two after notification, B clock advances and word maps to [0,2) | fixturesDir, control boolean |
| `12-clean.js` | Close tabs, erase keyed rows, restore client and fetch | Exact tables, two transient tombstones | None |
| `_shared/positions-audit.js` | After reinstall and gate, restore memory last | 39 exact preferences and flags, zero tombstones or dead objects | None |

## Before item 12

Use the [runner](../_shared/README.md) through the READY helper only.
Require OS outbound isolation and empty synthetic PDFs' destination library.
Pass the generated prefetch-A.pdf and prefetch-B.pdf directory as fixturesDir.
Run the table twice with fresh runner state, control false then true.
Install the authorized XPI after baseline and again after cleanup.
Check list and gate immediately after each install. Require ok at each step.
Always clean up, audit, inspect errors and reset. Keep WebDAV off throughout.
Only reader state simulates sign-in. Unknown calls and samples are rejected.

## Historical scripts

[Case](../../cases/prefetch-cache.md) · [All scripts](../README.md)

For #166 run 00 first and 90 last. Register fixtures in both the legacy
__ztts166 state and runner state. Use trusted Shift+Space if suspended.
These older scripts have different authorization and fixture requirements.

| Script | Checks | Expects (measured 2026-10-01, 1.16.4-beta3) | Params/state |
| --- | --- | --- | --- |
| `00-baseline-and-isolate.js` | Pref snapshot (+user-value status: the three `readAloud.prefetch*`, `cacheAudio`, old `prefetch`/`prefetchEnabled`), test-WebDAV isolation, Zotero version, errors ring, readers, position rows; mutes (volume 0), memory+default voice, debug store on, host minimized | WebDAV `destinationMatched: true`, switches suspended; this profile: local disabled (`local.enabled` false, Kokoro at `a remote host`), Zotero tiers off, new prefetch prefs no user value, old `prefetch` user 5 | writes `baseline` (`Zotero.__ztts166`) |
| `10-item3-8-first-read.js` | 3.8: cold-cache first read on fixture-c; per-start `session.prefetch`, audio probe, `(cached)` on replay | `sentences: 5, requests: 2`; first order exactly `from..from+4`; `peak: 2`; probe `running` + clock moved (2 trusted presses); 7 `(cached)` lines | reads `baseline`; writes `fixtures`, `item3_8` |
| `20-item1-reach-8-3.js` | 1: prefs 8/3 by hand, fixture-a, five starts; live synthesis lines vs segment lengths against `maxPosition+8`; prefs cleared | Every start: `orderLen 8`, order = `from..from+7`; `peak 3`; live lengths {132, 51, 49, 117} = indices {7..10} ≤ bound 12; `prefsCleared: true` | reads `fixtures`; writes `item1` |
| `30-item2-pane-change-mid-read.js` | 2: at 5/2, set `ztts-prefetch-sentences` to 10 **in the pane** mid-reading; next start's numbers; `stats.started` unchanged | Field 5→10; the first start after the write reads `sentences: 10`, `orderLen 10`; `startedUnchanged: true` | reads `fixtures`; writes `item2` |
| `31-item3-off-defaults-clamp.js` | 3: prefs 12/4 → off in the pane → 5/2 disabled, prefs hold; next start 5/2; on → 12/4; entry 50→20, 0→1 | All as stated; post-click starts keyed by the report's `from` advancing | reads `fixtures`; writes `item3` |
| `40-item4-one-at-once.js` | 4: 6 ahead / 1 at once on uncached text (numbers.pdf); `peak` over ~100 ms samples | 4 starts, `requests: 1`; `maxPeak 1` over 178 samples; 6 live synthesis lines | reads `fixtures`; writes `item4` |
| `50-item5-voice-switch-reach.js` | 5: at 6/2, trusted `Shift+.` switches to the player-list's adjacent voice; `voiceSwitch()` stage → committed; then `store.signal`, `session.voice`, the next start's order, live lines on the new voice | Adjacent of `local::af_bella` was `local::af_heart`; stages `preparing→committed` in 661 ms; `signal: false`; next start order 6 = `from..from+5`; 6 live synthesis lines after the commit | `root`; reads `baseline`; writes `fixtures` (both states), `item5` |
| `55-item6-zotero-standard.js` | 6: enable `zotero-standard.enabled`, at 4/1 pick the tier **while paused** (native path), `refreshCreditsRemaining()` (a credits query), read `minutesRemaining` BEFORE any Zotero synthesis — `< 2` or null ⇒ NOT TESTABLE; then Play and sample starts | `minutesRemaining: 120`; voice `bdd0dcc3-en-US` (no `::`); 3 starts `sentences: 4, requests: 1`, order 4 from `from`, `peak: 1`; `store.signal` false | `root`; reads `baseline`; writes `fixtures` (both states), `item6` |
| `60-item7-cache-off.js` | 7: half 1 custom OFF + cache on (replay `(cached)`); half 2 `cacheAudio` OFF on uncached text (a second local voice) — order fills, `notices.shown` flat after the first start | Half 1: starts 5/2, replay `(cached)`×3; half 2 (af_heart): 4 starts, order 5 each, `peak: 2`, `shown` flat at 2, 8 live lines, 0 cached | `root`; reads `baseline`; writes `fixtures` (both states), `item7` |
| `65-item8-old-pair-ignored.js` | 8: old `prefetch`=9 / `prefetchEnabled`=false by hand, the three new prefs cleared; the pane read (checkbox found by its `preference` attribute — it has no id); next start's numbers | Pane: custom checked, 5/2 enabled; starts read `sentences: 5, requests: 2`, order from `from`; old prefs restored exactly (user 5 / no user) | `root`; reads `baseline`; writes `fixtures` (both states), `item8` |
| `09-cache-key-local-stub.js` | Item 9 (#274): reader audio cache and a fresh voice-browser sample against a local silent OpenAI-compatible stub; change disabled Fish Speech's address, then the active model | Reader requests 1 → 1 → 1 → 2; fresh-pane sample requests 1 → 1 → 2; models `cache-model-a` then `cache-model-b`; 72-char reader input, 16,044-byte audio; no paid provider; prefs and fixture restored | `cacheFixturePath`, `stubBaseURL`; reads `_shared` acceptance baseline |
| `make-cache-fixture.py` | Reproducible one-sentence PDF consumed by item 9 | One-page, one-paragraph PDF; standard-library Python only | `python3 test/zotero-dev/scripts/prefetch-cache/make-cache-fixture.py --output .tmp/zotero-dev/issue274/cache-single-sentence.pdf` |
| `fake-openai.mjs` | Local OpenAI-compatible silent WAV endpoint for items 9 (#274) and 6 (#276); ephemeral loopback port; `/__stats` exposes only model/voice/length and fixture-specific booleans | 16,044-byte silent WAV; no request body or authorization header is stored | `node test/zotero-dev/scripts/prefetch-cache/fake-openai.mjs` |
| `90-cleanup-restore.js` | Fixture readers closed, items erased, every pref byte-identical (memory last), WebDAV connection + switches restored only after local state is clean and transports settled; verification block | `localClean/webdavConnectionRestored/syncRestored: true`, `errors: []`, position rows back to baseline (73) | reads `baseline` + `Zotero.__ztts166.fixtures` |

## Before you start

- Build: prove it by bundle (SHA-256 of the profile's `content/zotero-tts.js`,
  markers `prefetchSentences` + `dropSignal`, no `ready ahead of playback`),
  never the version string; then `zotero_plugin_list` + `diagnostics.startup()`.
- **`readAloud.defaultVoice`, not `readAloud.memory`, is the voice a new
  document reads with**: each fixture script points it at a Kokoro voice
  (baseline Fish would read otherwise). Both prefs are in `00`'s snapshot.
- A new document gains a `documentVoices.user/<key>` record only on a voice
  **pick**; plain reads added none (`90` verifies equality).
- State touched: the three `readAloud.prefetch*` prefs (each script clears
  what it set), `readAloud.volume`/`memory`/`defaultVoice`/`sameForAllDocuments`,
  `local.enabled` (enabled for the run — this profile has it off), test-WebDAV
  isolation, fixture items (fresh import per script, erased by `90`), the
  audio cache (text+voice keyed, in-process; a restart empties it).
- Zotero tiers are off in this profile: item 6 enables `zotero-standard.enabled`
  (a baseline user value of false — restored byte-identical); `minutesRemaining`
  is null until a Zotero-tier controller exists, so read it after the paused
  tier pick via `refreshCreditsRemaining()` (a query, no synthesis).
- Item 6's `selectTier` (and any tier/voice pick) rewrites
  `extensions.zotero.reader.readAloudVoices`; `90` restores it after the
  fixture tabs are closed (a reader observer would overwrite an earlier write).

## Limits

- Item 12 (#439) failed its first cleanup audit when Zotero tried to load
  a deleted attachment preview. After clearing the selection and waiting
  before deletion, both scenarios passed with zero dead-object errors.

- The report for a start lags one sample: key post-click assertions on the
  report's `from` advancing, not on position equality.
- `_readAloudSegments.segments` is null until the manager has prepared.
- Item 5's target is whatever the player list holds NEXT (sorted by
  creditsPerMinute, stable): assert the adjacent voice is a second `local::`
  voice before pressing; the list is read live from `manager.voicesForLanguage`.
- A chrome-scope `fetch` of `local.baseURL + '/v1/audio/voices'` failed in this
  environment (fallback voice used instead); pick uncached voices from the
  live manager list when it matters.
- Item 9's stub logs model, voice and input length only. No provider key is
  sent to it, and no remote or paid provider is enabled.
- Start the reusable stub from the script path above; it binds only to
  `127.0.0.1` and prints its ephemeral port as JSON. Item 6 (#276) uses its
  `/__reset` endpoint between the note and paragraph observations.
- 2026-10-01: script-started sessions stayed `suspended` until a trusted
  Shift+Space; no media-sink errors. If a reading stalls at position 0 with
  `open > 0`, suspect this first.
- 2026-10-01 (engine kit cross-ref): a close with a request in flight can
  surface one Zotero-side `can't access dead object` when the answer takes the
  fast cache path (see late-audio README) — the Engine's own drop path is clean.

## Runs

- 2026-12-27 · [#439](https://github.com/xujialiu/Zotero-OpenReader/issues/439#issuecomment-8111258438)
  · 1.17.10-beta11, Zotero 10.0.11 · Item 12 PASS in both modes.
  All six steps above ran. B advanced 0.059 → 0.603 and 0.064 → 0.613 s.

| Date | Build | Report | Items | Notes |
| --- | --- | --- | --- | --- |
| 2026-10-01 | 1.16.4-beta3 (xpi 031feb80…, bundle 6277443d…) | [#166](https://github.com/xujialiu/Zotero-OpenReader/issues/166) | 3.8, 1, 2, 3, 4 PASS; 5–8 NOT RUN (owner stopped the run) | First run of this case/kit. Two 3.8 attempts failed on the default-voice discovery (Fish read) and the suspended-output discovery before the PASS; items 1 and 3 ran twice. |
| 2026-10-01 (evening) | 1.16.4-beta3 (same bundle proven in the profile) | [#166](https://github.com/xujialiu/Zotero-OpenReader/issues/166) (remaining items) | 5, 6, 7, 8 PASS | Owner stopped the earlier run; this pass finished the case. Item 5 first try (adjacent voice af_heart, committed 661 ms). Item 6 first attempt returned `minutesRemaining: null` (read before any Zotero controller exists — a decision-order bug, fixed to read after the paused tier pick via the credits query). Item 7 stopped the pass once on a script bug (`toggleReadAloudPopup` called on the manager), fixed and rerun clean. Item 8's first pane read found no checkbox (`ztts-prefetch-custom` has no id — it carries a `preference` attribute), fixed and rerun clean. All PASS rows above are from these reruns. |
| 2026-11-30 | 1.17.5-beta (XPI SHA-256 `a67f99e6…`), Zotero 10.0.9 | [#274](https://github.com/xujialiu/Zotero-OpenReader/issues/274) | Item 9 (#274) PASS | Local stub only: reader cache 1 → 1 after repeat and disabled Fish address change, then 2 after model change; fresh voice-browser pane 1 → 1 → 2. Silent audio; provider settings, fixture item and position rows restored. |

[1.17.5-beta verification record](https://github.com/xujialiu/Zotero-OpenReader/issues/274#issuecomment-7271018248).

### Two-reader check in a disposable profile

| Script | Check and expected result | Parameters |
| --- | --- | --- |
| `pending.mjs` | Start the local fixture. The first plain response is empty and the first captioned response waits 2.5 s. | ZTTS_FAKE_PORT, ZTTS_FAKE_LOG |
| `readers.js` | After the Provider probe and local setup, duplicate fixture A. Keep both IDs in state.pair. | item, key |
| `pending.js` | One synthesis POST for the target. A pauses while B receives the clip. | None |
| `control.js` | After engine/skip.js, replay in each reader. Both clocks advance. | None |

The December 19 run used the replacements kit's `00-baseline-six-fix.js`
and `01-preinstall-isolate.js`, a standalone copy of fixture-a.pdf and
a disposable profile with no readers. WebDAV, both paid tiers and
external Providers were off, and volume was zero. The baseline held the
original sync bookkeeping and its user-value flag in memory.

The loopback server handled synthetic text and wrote a temporary log.
The run used provider-replies/probe.js, then
replacements/02-configure-local-voice.js with local::af_bella as default
and caching on. readers.js and pending.js supplied the two-reader
observation. engine/skip.js activated the reader before control.js.
The later observations used engine/catalog.js, engine/finish.js and
reading-positions/position.js, then replacements/switches.js with both
Players closed.

Cleanup registered both fixture IDs in state.sixFix.items, ran
replacements/99-cleanup-sixfix.js, removed residual fixture records and
restored sync bookkeeping, with voice memory last. The run checked
preference flags, zero rows, windows and tabs, then stopped the server
and removed the temporary profile after handoff.

[2026-12-19, 1.17.9-beta2, Zotero 10.0.11, focused PASS and limits](https://github.com/xujialiu/Zotero-OpenReader/issues/313#issuecomment-7862968758).
