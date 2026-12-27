| Script in order | Live check | Expected | Parameters |
| --- | --- | --- | --- |
| _shared/flw-gate.js then _shared/flw-baseline.js | Startup, hashes and isolation, named snapshot | All steps ok, v6, empty DB, muted and offline | issue 517 or 526 |
| _shared/flw-stage.js | Guard fetch and set 1× local voice | Loopback only, sentence mode at 50% | stubPort, mode snapshot/pdf/epub |
| flw-open.js | Import, snapshot parent and SDT when applicable | One listed synthetic voice | mode, inputs directory for snapshot |
| _shared/flw-tools.js | Clock and trusted key helpers | Running, moving clock | mode |
| flw-article.js | 517, native start then paused returns | Inner +306 at fixed 422, clamped endpoints move root once each | — |
| flw-gap.js | 526, PageDown while reading, Shift+R in gap | Retained mark, same stored row, return in 4000 ms, next target distinct, M still | — |
| _shared/flw-exit.js then flw-teardown.js | Close, restore flow, remove items including parent and keyed SQL | Empty tables, idle | — |
| _shared/flw-idle.js then _shared/flw-gate.js and _shared/flw-audit.js | Stop stub and reinstall same XPI between idle and gate | Prefs exact, memory last, empty DB, no hooks, minimized | — |

- Follow [geometry](../auto-scroll/README.md) offline setup and cleanup
  per format. Skip historical scripts. Use `_shared/run.js` in table order.
  Call `run.one({ root, kit, script, params })` with filenames only and
  kit `_shared` for prefixed steps or `player-following` otherwise.
  Retain state. Case 10 uses snapshot-internal-scroller.html with
  p0/p12/p24 and a temporary right margin to clear the Floating panel.
  Case 11 uses fixture-c.pdf and return-key/return-key.epub.
- **Limits.** The snapshot repeat stopped in M before playback.
  Use Shift+M to return to A before native start.
- **Run** · 2026-12-27, 1.17.10-beta9, Zotero 10.0.11. All rows ran.
  [#517] PASS, both clamped ends visible.
  [#526] PASS, first motion 43/48 ms after gap start.

[#517]: https://github.com/xujialiu/Zotero-OpenReader/issues/517#issuecomment-8110821604
[#526]: https://github.com/xujialiu/Zotero-OpenReader/issues/526#issuecomment-8110822663

# Scripts for Player following (#153, #188, #285)

[Case](../../cases/player-following.md) · [Checklist index](../../README.md) · [Runner](../_shared/README.md)

## Issue #301 supplemental run (2026-12-04)

| Script | Checks | Expected / measured | Parameters |
| --- | --- | --- | --- |
| `301-snapshot-element.js` | Natural live word following in a real 180-marker internal-scroller snapshot | Snapshot article is the scroller; natural audio must advance before word movement is judged | `snapshotPath` |
| `301-controlled-active-words.js` | Controlled successive active words delivered to the attached production follower after natural audio clock suspension | Same-line neighbor stable; later offscreen word scrolls inside article; M leaves both article and root fixed | `snapshotPath` |

The controlled supplement imported a real Zotero snapshot, constrained the article to 12rem, and used 26 real Kokoro Provider timings from its Segment. For each selected word, it set the manager's active Segment/timestamp index, called Zotero's `_composeReadAloudStateSnapshot()`, then passed that state to the live view's `setReadAloudState()`. The installed DOM follower and `navigateToSelector` were left intact; no navigation command or follower replacement drove the result.

**2026-12-04 / 1.17.7-beta4 / Zotero 10.0.9: natural audio NOT TESTABLE** because the AudioContext remained suspended at playbackTime 0. The controlled supplement **FAIL**: “This” and “single” shared top 20.85px with `article.scrollTop=0`; later `marker012` began at 548.85px below the 522px article viewport. After 11 deliveries, article scrollTop was still 0 and the word remained below view; root scrollY stayed 0. The follower reported `last.reason="element"`. Clicking the live Player mode control entered M (`following:false`); controlled `marker013` and `marker014` stayed at article scrollTop 0 and root scrollY 0. Cleanup confirmed fixture gone, 0 readers, 0 positions, restored prefs, minimized host.

**2026-12-04 / 1.17.7-beta5 / Zotero 10.0.9: controlled §9.2 PASS; natural playback NOT TESTABLE.** Natural run confirmed a 522px viewport-sized root, 2,250px article, 180 markers and 26 real Provider timings; AudioContext stayed `suspended`, playbackTime 0→0. The controlled run used the same real snapshot and timings in a 192px-wide article: “This” and “single” both had top 20.85px at article scrollTop 0. Later `marker012` began at 548.85–574.35px; the production element follower placed the full range at `article.scrollTop=300`, rect 248.85–274.35px, fully inside the 522px viewport. Twelve settling samples held that offset; root scrollY remained 0 and `last.reason="element"`. M set `following:false` and kept article offset 300/root 0 for `marker013` (284.05px) and `marker014` (319.25px). The driver delivered actual Provider indices through Zotero's composed reader snapshot to the attached production view. Both snapshots cleaned up with zero readers/positions and restored prefs. [#301](https://github.com/xujialiu/Zotero-OpenReader/issues/301#issuecomment-7394019439)

Run IDs: `2026-12-04-1.17.7-beta5-sixfix-session89603-follow301-natural` and `…-follow301-controlled`.

## Issue #285 kit (2026-12-02)

| Script | Checks | Expected | Parameters |
| --- | --- | --- | --- |
| `285-00-baseline-isolate.js` | Private baseline for the disposable instance | No owner readers, positions empty, folder off, volume zero, System enabled | — |
| `285-00c-seed-system-voice.js` | Seed the listed macOS System Albert voice | Exact readback, volume zero, Zotero voice tiers off | — |
| `285-01-driver.js` | Load the fixture driver for trusted keys, Player buttons, physical geometry and Engine diagnostics | Original disposable baseline present | `itemPDF`, `itemEPUB`, `itemSnapshot` |
| `285-03-dom.js` | Scrolled and paginated EPUB, and an actual web snapshot in P. Fresh default M in both EPUB layouts | Each pane has more than two viewport spans of travel. Live advancement scrolls or turns the following pane only. M leaves both off-target panes fixed. | `domFixture` (`epub` or `snapshot`), `epubFlow` (`scrolled`, `paginated`, or `null` for both), attachment IDs above |
| `285-02-pdf.js` | §8 PDF replay with both defaults, both reference sides, Player and shortcut commands, split lifecycle and Reading Mode | A/P/M and aria agree after the Player poll. Actual geometry and the spoken segment match each command. Real audio advances while the reference stays fixed. | `itemPDF` |
| `285-02c-manual-resplit.js` | Native Appearance re-split with a paused M session, then trusted browsing and Player M click | New secondary is patched and has the current paused segment at readiness. Both browsed panes return to the spoken page in A. | `itemPDF` |
| `285-02b-split-readiness.js` | Positive control with the paused state already published in a horizontal split | Both panes return to the spoken page in A, paused | `itemPDF` |
| `285-98-close-restore.js` | Close fixture players and readers and restore prefs, native state, disk rows and window geometry | `okOnDisk: true`, retained items present, library selected, host minimized | `itemPDF`, `itemEPUB`, `itemSnapshot`, `keepItems`, `baselineRun` |
| `285-99-audit.js` | Confirm startup and exact final baseline, review errors, restore the debug store | `ok: true`, `debugRestored: true`, zero disk and in-memory position rows | `keepItems` |

- Use the exact disposable-session helper for every bridge call. Snapshot the original
  baseline before installation, then match the XPI and bundle hashes, startup and WebDAV isolation.
  Use `fixture-c.pdf`, the long return-key EPUB and the same text imported as a real snapshot.
  The four prepared items are retained. Pass `baselineRun` so cleanup can identify state files
  created by this run. Take `playerLayoutBefore` before switching the Player to Floating panel.
- Run EPUB and snapshot as separate runner groups so each gets its own parameters. Check their
  full result's `ok` before advancing. Run the native re-split after the PDF replay leaves
  its paused M session open. The beta4 positive control requires a paused, established
  horizontal split with the Read Aloud state already published to both panes.
- Restore and focus the host for physical measurements and trusted keys. Use PageDown for
  browsing. While the Player is active, ArrowRight is a sentence Skip. Allow the Player's
  normal poll to update the letter and enable Pause after the Engine starts. A controlled
  seed or off-target placement is marked in the evidence. The real advance traces sample
  playing audio, segment indices and geometry without issuing a Skip in that interval.
- Restore while the folder is off and transports are idle. An EPUB can create a local
  shared-position entry with the folder off. The restore checks that each such entry maps
  to a fixture and that the original shared-position tables were empty. If the sampler still
  holds a test position after disk and preference restoration, reinstall the identical XPI
  in place, verify startup and run the final audit. Keep the disposable available for the
  main session.

**[Run 2026-12-02, 1.17.6-beta5](https://github.com/xujialiu/Zotero-OpenReader/issues/285#issuecomment-7324699088), commit `8acb41f`.** Baseline and §8 PASS. The PDF replay
passed 35 checks. The paused M re-split regression passed through native Appearance controls.
The scroll ranges were 13994 px in each scrolled EPUB pane, 30 spreads in each paginated
pane, and 9743/9775 px in the two snapshot panes. Real P playback moved only the follower
in each layout. The beta4 positive control was last executed on beta4. The full beta5
results are in `.tmp/zotero-dev/2026-12-02-1.17.6-beta5-player-following-285-*`.

## Issue #188 kit (added 2026-10-18)

The DOM follower's `kind` per view: `snapshot` and `reading-mode` rows in `diagnostics.autoScroll()`.
Fixtures: the return-key HTML snapshot imported as a real snapshot (`importSnapshotFromFile` under a
parent item + `Zotero.SDT.ensure`, limitations §9) and fixture-a/fixture-c PDFs. The run holds
`state.fix4Prefs` (the pref snapshot), `state.fix4Items`, `state.fix4RowsBaseline`.

| Script | Checks | Expected | Params |
| --- | --- | --- | --- |
| `188-00-baseline-isolate.js` | Private pref snapshot (18 names + documentVoices.*), mute, memory seed (System voice), WebDAV folder off | folder false; the owner reader untouched | — |
| `188-01-import-fixtures.js` | Snapshot import + `SDT.ensure` true; fixture-a import | rows at baseline | `snapshotHtml`, `fixtureA` |
| `188-02-open-snapshot-player.js` | Item 1a: row `kind: "snapshot"`, `patched: true`, `following` = the Player's A; audio-device probe | pass true | — |
| `188-03-reading-mode-attach.js` | Item 1b: Reading Mode on via the Appearance popup; the row flips within one sentence; no Player reopen | kind "reading-mode", patched true | — |
| `188-04-shiftR-once-m.js` | Item 2: M (fresh tab on default false), wheel+scroll away, trusted Shift+R returns once (`last.reason "return"`), three sentences scrollY stable, still M | pass true | — |
| `188-05-stop-play-pause-resume.js` | Item 3: stop/play and pause/resume in M — no page movement, still M | pass true | — |
| `188-06-wheel-turns-m.js` | Item 4: in A, a trusted wheel disengages at once (row reason "wheel", Player M) | pass true | — |
| `188-07-a-scroll-styles.js` | Item 5: each scroll style places at the reading line (`last` reason sentence/cut, scrollY == `last.top`); Top bar (layout top) covers 34 px, the 30% line sits below | stylesPass true | — |
| `188-08-reading-mode-steps.js` | Item 6: steps 2-4 in Reading Mode on fixture-c (element scroller; PageDown is the manual input — a synthesized wheel is not delivered into the SDT document) | all steps pass | `fixtureC` |
| `188-99-cleanup.js` | Item 7: readers closed, items erased, rows back, doc-voice records back, defaultAutoScroll restored | pass true | — |

Before you start: bridge up; WebDAV folder off (`188-00`); install the xpi, `zotero_plugin_list` =
manifest `-betaN`, `diagnostics.startup()` all ok. **The host window must be RESTORED for
188-04…188-08**: `visible()` in dom-follow.ts refuses placement at `windowState === 2`, and a
synthesized wheel does not reach the view document while minimized. Minimize again afterwards.

Environment facts this run paid for (macOS, Zotero 11.0-beta.1):

- DOM views scroll the view's own window (`view.iframeWindow`), not the shell; scrollY reads and
  `windowUtils` must target it. A trusted wheel delivered from the SHELL disengages following
  (reason "wheel") but a synthesized wheel does not drive the scroller — pair the wheel with a
  `scrollTo` for the distance.
- Reading Mode (`SDTView`): its root does not scroll — placements carry `last.reason "element"`
  (the #188 element path, observed live); the trusted keyboard (TIP PageDown) disengages with
  reason "keyboard"; no synthesized wheel delivery at all.
- `KeyboardEvent` init objects need `Cu.cloneInto(init, win)`; a paused pick before the first audio
  has no segment to return to (`_resolveSegmentSelector` null) — wait for it.
- macOS System voices have no word timings: `line` style falls back to sentence placement
  (`last.reason "sentence"`).

## 2026-10-18 run (1.16.12-beta6, xpi sha256 781ccd7b…, commits a5edad5…d9343a5)

All of §7's items PASS: snapshot/reading-mode attach (202/276 ms flips), Shift+R once
(208-259 ms, three stable sentences), stop/play + pause/resume zero movement, wheel→M, all three
scroll styles placed at target (delta ≤ 1 px), Reading Mode steps 2-4. Cleanup: 4 fixture items
erased, rows 75→75, documentVoices back to the baseline 58. Two attempts of each script that
failed on the environment (minimized window, Xray windows, the catalog race) were revised above;
their results are in `.tmp/zotero-dev/2026-10-18-1.16.12-beta6-player-following-*`.

## Isolation incident and unresolved restoration (2026-09-27 — historical, still open with the owner)

The first fixture import of the #153 run ran with Zotero core auto-sync enabled; disposable
fixture metadata reached the owner API/test WebDAV and the original-state restoration of that run
could not be established (see the git history of this file for the full record). Later runs,
including this one, take exact typed private snapshots and restore them; the open decision about
re-enabling sync is still the owner's.

## Historical runs (superseded behavior)

| Date/build | Coverage and result | Run |
|---|---|---|
| 2026-09-27 / 1.16.1-beta | #153: A/M per tab, defaults, keys, paginated return observed; PDF/scrolled-EPUB physical return NOT TESTABLE (native smooth scroll inert) | see the git history of this README |
| 2026-09-16/17 / 1.12.12-beta | #153 baseline, ui4, shortcuts2, return-compare2, boundary2 — all PASS | `2026-09-16-1.12.12-beta-player-following-*` |
