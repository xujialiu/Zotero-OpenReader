| Script in order | Check | Expected | Params |
| --- | --- | --- | --- |
| hl-baseline.js, hl-stage.js | #669 empty signed-out READY, silent stub | Four empty tables, isolated, local, zero rejects | issue=669, stubPort, mode=local |
| upgrade-open.js | Import once and pin identity | Same selected tab, idle, safe | input (absolute scratch EPUB) |
| upgrade-frame.js | 3.5.6 at 1×, rebind after each install | Same view, real, visible, 27/27 red words and green sentences, one Follow frame | phase, prefix, start, end, n, lengths, followLine |
| upgrade-prepare.js | After phases 0 and 1 only | Player closed, fetch restored, same view | — |
| upgrade-cleanup.js | After phase 2 or interruption | Original flow, no ranges, four empty tables, HTTP and fetch restored | — |
| upgrade-audit.js | After stopping stub, settle sync stamp | No pref differences, idle, minimized | — |
| practice-open.js | #663 only, staged READY | Signed out, empty, local only, muted, selected idle reader | stubPort |
| practice-frame.js | Scrolled 3.5.5 at 0.5× | Native /11 P 2–10, real 3–11, fifth text 4–12 red between green pieces, joined, no overlap | tmpDir (runner) |
| practice-close.js | Restore flow and erase fixture | Inactive, no ranges, four empty tables | — |
| practice-audit.js | After identical reinstall | safe, idle, zero rows and tombstones, all prefs true, host 2 | — |
| repeat.js | 3.5.4 after shared offline setup issue 575 | First node 1–5, real timing, two distinct placed lines | repeat, folder under tmpDir containing repeat.epub |
| _shared/positions-gate.js | Active JAR, startup, PID, schema and isolation | Both candidate hashes match, all steps ok, v6, idle, off, muted | none |
| hl-baseline.js | Empty disposable profile, named prefs, HTTP guard and debug store | Four empty tables, no readers or attachments, isolated | issue 493, 494 or 515 |
| hl-stage.js | Intercept sandbox fetch, verify stub and stage one voice | Safe, zero rejects, 50% speed, sentence green `#00ff00` at 20%, word red `#ff0000` at 50% | stubPort, mode |
| hl-open.js | Import or reopen and check signed-out catalog | Exactly the staged voice, idle selected tab | inputs, mode |
| hl-frame.js | #493 or #494 at index 0 or 1, source CFI, ranges, screenshot and clock | Case CFI, full green stand-in or red The plus exact green remainder, no overlap | mode |
| hl-close.js | Between modes only | Player and tab closed, idle | none |
| hl-panes.js | #515 long sentence, Appearance Reading Mode or vertical split then paused reopen | Two consecutive timed words per pass in each patched view. Green/red/green covers the displayed sentence exactly once, with no overlap. | mode |
| hl-reference.js | EPUB split only, PageDown secondary then resume | A to P. After resume, primary moves over 12 CSS px and secondary moves at most 1 CSS px (observed 25 and 0). | none |
| hl-exit.js | EPUB split only | Original flow, no split or remaining ranges | none |
| _shared/standalone-attachment-teardown.js | Close, erase, keyed SQL and fetch restoration | Exact tables, no requests rejected | none |
| _shared/flw-idle.js | Disable both fixture providers before reinstall | Idle, folder off | none |
| _shared/positions-gate.js | After session-bound reinstall of same XPI | Same hashes, clean startup, folder false | none |
| _shared/flw-audit.js | Restore named prefs and user flags, memory last, errors and state | No differences, rows, hooks, tabs, alerts or dead objects, minimized | none |

## Before you start

For #669 use the session helper and shared run.one throughout. Ping, list,
check startup, both hashes, folder off and mute. Minimize before baseline.
Stock storage and backup defaults are allowed on this signed-out profile.
Use the silent stub below. Keep input and prefix private. Pass start=138,
end=142, n=27 and lengths=[137,4,35]. Run frame for phases 0, 1 and 2.
After each prepare, list/install/list the candidate, verify startup,
isolation and both hashes before frame. Never reopen the tab.
Use the line of Follow setState's Reflect.apply in the installed bundle
(15824 then 15830 here). Check delegated for one such frame, including
prior builds, and /9:47 to /7:47. Compare tmpDir/upgrade-{phase}.png.
Read errors and clear only this case's state and params after audit.
A first probe missed attempt() one line earlier. Check both call sites.
An in-memory deletion can remain until disposal. Do not install a third time.

For #663 only, use a fresh disposable profile prepared with
`hl-baseline.js` (the #515 guard), `hl-stage.js` in local mode,
the timed loopback stub and the [3.5.5 fixture](../../cases/highlight.md)
at `.tmp/highlight.epub`. Keep the prepared `highlightCase` runner state.
Ping, list, check startup and isolation.
Use shared run.one with kit highlight for the four practice scripts.
Check inner results including practice.png under tmpDir. After close,
clear the in-memory deletion via the same XPI. Before list/install/list run
`const {practice:s,highlightCase:h}=Zotero.ZoteroTTSRun.state;if(!h.safe()||!h.bound())throw Error("guard");s.guard=Cu.getGlobalForObject(Zotero.ZoteroTTS.startup).fetch;h.unbind();return JSON.stringify([typeof s.guard,h.unbind])`.
Check startup and folder again, then audit to rebind. Read errors and delete
only state.practice. Return the staged session and stub for disposal.
Use the reader catalog. Direct HTTP is blocked. Use i._sdt.mapper across
realms and engine().readers for the clock. Earlier probes missed those paths.

### Other cases

- Check the resolved colors against the eight-digit RGBA values. Sentence
  green is RGB (0, 255, 0) at 20% opacity (`#00ff0033`). Word red is
  RGB (255, 0, 0) at 50% opacity (`#ff000080`).
- Use an empty signed-out disposable READY session with OS egress
  blocked, only System enabled, WebDAV off and volume zero. Ping and
  list through the session helper. Verify gate results yourself.
- Use the [shared runner](../_shared/README.md) one script at a time.
  Pass bare filenames to `run.one({ root, kit, script, params })` with
  `kit` set to `_shared` for prefixed steps and `highlight` otherwise.
  Keep runner state across calls. Stop on errors and clean up.
  Even when `ok` is true, compare each word against the
  timestamp, both panes and the case. Returned results are capped.
  Save full pane results before reuse.
- Create `.tmp/zotero-dev/highlight-beta9-live` for PNGs. Start the
  [silent stub](../replacements/fake-kokoro-server.mjs) on a fresh
  loopback port with default af_bella. Set stubPort to that number.
- For #530 use `issue=515`, `mode=pdf` and an immediate reply. Expect
  `ok=true`, `local=true` and `bad=0`. Go straight from stage to teardown.
  Keep timeouts and late replies in the
  [VM tests](../../../voice-fixture-stage.test.ts).
- For #493 and #494, run
  `python3 test/fixtures/reader-regressions/prepare.py` from the repository
  root. Set `inputs` to the directory it prints. `hl-open.js` appends
  `compound.epub` to that path. Remove the temporary directory after both
  runs.
- For each of #493 and #494 run gate through frame in compatible mode.
  Close, repeat stage/open/frame in local mode on the same stub and
  attachment, then tear down. Keep both EPUB footnote switches off.
- For #515 run separate pdf and epub passes with fixture-c.pdf and
  return-key/return-key.epub. Run gate through open, then panes.
  Only epub needs reference and exit. Keep the tab selected, restore
  for rendering and focus for trusted PageDown.
- If setup fails before opening a reader, skip playback. For an
  interrupted split run exit first. Always run teardown and idle,
  stop the stub, list/install/list the verified candidate in the same
  profile, then gate and audit. Read errors, reset and remove the
  runner between passes.

**Repeat** · 2026-12-27, 1.17.10-beta11, Zotero 10.0.11.
[#530](https://github.com/xujialiu/Zotero-OpenReader/issues/530#issuecomment-8112055313)
515/pdf setup PASS. Gate, baseline, `hl-stage.js` (local, bad 0),
standalone teardown, idle, same-XPI gate and audit passed. One listing,
no import or playback. All 44 prefs and flags matched. Delays stay in VM.

# Scripts: The highlight and its colors

[Case](../../cases/highlight.md) · [Checklist index](../../README.md) · [All scripts](../README.md)

For #114, see the [Highlight levels kit](../highlight-levels/README.md).
Its 08-sentence-switch.js checked six style fields and the next state push.

## Limits

- The first pass stopped at the #529 control before #530 ran.
- On beta9 a null range broke the first comparison. Skip unresolved
  selectors as in the successful retry. A scratch wrapper also misread
  a successful reset and was corrected. Static frames cannot establish
  motion quality. The PDF lacked a single-line comparison frame.
- Only the `style` field and the Sentence-switch's "next push" timing were
  in scope for the earlier fixture A run.
  `patched`, `awaitingPage`, the attach-on-open
  behavior, the `highlight: effective granularity null` log line, and the
  screenshot are unclaimed here — fixture A was closed at this run's
  cleanup before any of those were considered.
- See [`../highlight-levels/README.md`](../highlight-levels/README.md)'s
  Limits for what applies equally to any script touching these fixtures
  (the EPUB's audio, `selectVoice()`, the resident settings pane).

## Runs

| Date | Build | Issues | Results | Scripts last run |
| --- | --- | --- | --- | --- |
| 2026-12-27 | 1.17.10-beta9 on Zotero 10.0.11 | [#493](https://github.com/xujialiu/Zotero-OpenReader/issues/493#issuecomment-8110651516), [#494](https://github.com/xujialiu/Zotero-OpenReader/issues/494#issuecomment-8110651948), [#515](https://github.com/xujialiu/Zotero-OpenReader/issues/515#issuecomment-8110652298) | 3.5.1–3.5.3 PASS. Optional single-line PDF comparison NOT TESTABLE (multiline only, no stand-in frame). | All 12 scripts in the beta9 kit before consolidation |

- **2026-09-16, 1.12.11-beta3, Zotero 10.0.3-beta.1+cfec88e31**: 3.5's
  `style` field and 5.5's Sentence-switch timing rule, both PASS. Full
  table on this run's reply (issue #114 verification); the script is
  `../highlight-levels/08-sentence-switch.js`.

2026-12-29 beta4 on Zotero 10.0.11, #575 repeat.js PASS, results in [#575](https://github.com/xujialiu/Zotero-OpenReader/issues/575#issuecomment-8174211888). Build repeat.epub as in the case with 28 numbered paragraphs before and after. Wait for the second timestamp to compare both lines. Use shared stop and keyed cleanup.

2026-12-29 beta5 Zotero 11.0, #575 repeat.js PASS. Real timestamps and first/second DBAs nodes at 1–5, placed lines at 1285.65 and 1313.68. Results in [#575](https://github.com/xujialiu/Zotero-OpenReader/issues/575#issuecomment-8174211888).

2026-12-30, 1.18.3-beta2 on Zotero 10.0.11. [#663 evidence](https://github.com/xujialiu/Zotero-OpenReader/issues/663#issuecomment-8209373676). Item 3.5.5 PASS, all four practice scripts.

2026-12-31, Zotero 11.0.1, 1.18.4-beta2 → beta3 → beta3.
[#669 verification](https://github.com/xujialiu/Zotero-OpenReader/issues/669#issuecomment-8250039440).
3.5.6 PASS, baseline, stage and all five upgrade scripts. One memory
tombstone until disposal, zero disk rows.
