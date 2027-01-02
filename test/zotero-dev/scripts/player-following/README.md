| Script in order | Live check | Expected | Parameters |
| --- | --- | --- | --- |
| _shared/positions-gate.js then _shared/flw-baseline.js | Startup, hashes and isolation, named snapshot | All steps ok, v6, empty DB, muted and offline | issue 517 or 526 |
| _shared/flw-stage.js | Guard fetch and set 1× local voice | Loopback only, sentence mode at 50% | stubPort, mode snapshot/pdf/epub |
| flw-open.js | Import and verify the snapshot parent and SDT when applicable | One listed synthetic voice. For the #529 failure control expect an import error after the parent is saved. | mode, inputs directory for snapshot |
| _shared/flw-tools.js | Clock and trusted key helpers | Running, moving clock | mode |
| flw-article.js | 517, native start then paused returns | Inner +306 at fixed 422, clamped endpoints move root once each | — |
| 697-selection.js | Item 13 after tools, scrolled EPUB, Shift+Space | Segment 20 selection matches speech, running clock, A/start at 50% | issue=526, mode=epub |
| 697-resume.js | Item 13 after tools, PDF, embedded Play | Segment 10 visible M → A/start, away stays M, running clocks | issue=526, mode=pdf |
| 697-split.js | After 697-resume, split, Stop/replay and re-split | P/mixed, +70 px corrected to ±1 px twice, page 8 fixed, advancing clocks | issue=526, mode=pdf |
| flw-advance.js | [#664](https://github.com/xujialiu/Zotero-OpenReader/issues/664#issuecomment-8213414100), item 12, 1×, sentence delay off | Visible → A, away → M until visible advance, explicit M stays, timed line → A | issue=526 for shared setup, trial=visible, away, manual or line (PDF only) |
| flw-gap.js | Historical #526. For persistent M on #664, insert Shift+M before PageDown. | Retained mark, same stored row, return in 4000 ms, next target distinct, M still | — |
| _shared/flw-exit.js | After playback, close the Player and restore flow | Inactive, original flow | — |
| flw-teardown.js | Remove fixture, snapshot parent and keyed rows | Exact tables, idle, `parentGone=true` for a saved parent | — |
| _shared/flw-idle.js then _shared/positions-gate.js and _shared/flw-audit.js | Stop stub and reinstall same XPI between idle and gate | Prefs exact, memory last, empty DB, no hooks, minimized | — |
| 697-final.js | After audit before reset, empty disposable only | Clear diagnostic-created machine ID if originally absent, zero differences and rows | — |

- Use [offline setup and cleanup](../auto-scroll/README.md) per format.
  Keep runner state. For #526, #664 and #697 use fixture-c.pdf and
  return-key/return-key.epub. Run the named files in their own kit.
- **#697** · macOS Zotero 11.0.1, 1000 × 600, page width. PDF scripts activate
  the app. For this disposable profile only, match 2 backups and window
  state 3 in a scratch baseline. Keep all other checks. Audit before 697-final.
- [Beta](https://github.com/xujialiu/Zotero-OpenReader/issues/697#issuecomment-8297770673) · 20936c72. Selection and resume PASS, re-split FAIL, replay untested.
- [#697 PASS](https://github.com/xujialiu/Zotero-OpenReader/issues/697#issuecomment-8298010074) · 2027-01-02, 412f6501, 1.18.8-beta2.
  Activate and let layout settle first. Audits flagged minimization only.
  Window, tab and prefs matched after clearing the diagnostic ID manually
  for EPUB and with 697-final for PDF. Reset and remove the runner.
- **#664 PASS** · 2026-12-30, 70cb9ea2, 1.18.3-beta3, Zotero 10.0.11.
  Run trials after tools, exit through audit per format. PageDown for away,
  otherwise add 85 px. Allow 1.4 px initial PDF drift. Compare clocks
  within sentences and run IDs across them.
- For snapshot runs set issue=517 and mode=snapshot. Use the output of
  `python3 test/fixtures/reader-regressions/prepare.py` as `inputs`.
- [#529 control](../../cases/player-following.md) · Repeat baseline through stage
  from empty with fresh state and HTML. For one flw-open, wrap
  `Zotero.Attachments.importSnapshotFromFile` in memory. Reject the matching
  Harbor crossing import once with a distinct error. Check parent ID/key/lib,
  file, canonical URI, title, MIME and charset. Forward other calls unchanged.
  Restore and verify identity in finally. Require one call, one rejection,
  that error, one real parent and no child or reader. Never edit state or
  remove a child to pass. Run flw-teardown directly. Keep state on failure.
  Verify parent gone before idle. Remove copy after audit. [VM erase tests](../../../player-following-cleanup.test.ts).
- Shift+M restores A. The probe adjusts the right margin. First control FAIL.
  SDT failed after import. Erased 43 and parent 42. Empty and prefs exact.
- [#529](https://github.com/xujialiu/Zotero-OpenReader/issues/529#issuecomment-8112054862) · 2026-12-27, 1.17.10-beta11, Zotero 10.0.11. Item 10 passed twice.
  Revised control PASS. Erased parent 46 and matched 49/49 and 48/48 prefs.
- **Run** · 2026-12-27, 1.17.10-beta9, Zotero 10.0.11. All beta9 steps ran.
  [#517](https://github.com/xujialiu/Zotero-OpenReader/issues/517#issuecomment-8110821604) PASS at both ends. [#526](https://github.com/xujialiu/Zotero-OpenReader/issues/526#issuecomment-8110822663) PASS, motion 43/48 ms after gap start.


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

- Use the disposable helper. Baseline before install, verify hashes,
  startup and WebDAV isolation. Retain all four items and baselineRun.
  Save playerLayoutBefore before Floating. Run fixture-c.pdf, the long
  return-key EPUB and its snapshot separately. Restore and focus.
- PageDown browses, ArrowRight skips. Wait for the Player poll and
  measure natural advances. Re-split after paused M. The beta4 control
  requires paused horizontal split with both panes initialized.
- Restore offline and idle. Check initially empty shared tables for
  fixture-only entries. Reinstall and audit if a Position survives.

**[Run 2026-12-02, 1.17.6-beta5](https://github.com/xujialiu/Zotero-OpenReader/issues/285#issuecomment-7324699088), `8acb41f`.**
Baseline and §8 PASS, including 35 PDF checks and paused M re-split via
Appearance. In P only the follower moved. EPUB ranges were 13994 px or
30 spreads per pane, snapshot ranges 9743/9775 px. The beta4 control
last ran on beta4. See `.tmp/zotero-dev/2026-12-02-1.17.6-beta5-player-following-285-*`.

## Issue #188 kit (added 2026-10-18)

Check `kind` in `diagnostics.autoScroll()` with the return-key snapshot
under a parent (limitations §9) and the fixture-a and fixture-c PDFs.
Retain `state.fix4Prefs`, `state.fix4Items` and `state.fix4RowsBaseline`.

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

On macOS with Zotero 11.0-beta.1, run `188-00` with the bridge up,
then install and verify the beta and startup. Keep the host restored
for 188-04…188-08 and minimize afterward. Target `view.iframeWindow`
for offsets and `windowUtils`. A shell wheel disengages Follow. Pair a
synthetic wheel with `scrollTo` for distance. In Reading Mode use trusted
PageDown for the element scroller. Clone event data with `Cu.cloneInto`.
Wait for the first Segment before Return. System voices use sentence
placement without word timings.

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
