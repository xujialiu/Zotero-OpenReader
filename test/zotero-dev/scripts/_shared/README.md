| Shared script | When to run it | Expected | Params |
| --- | --- | --- | --- |
| `window11.js`, `close-window11.js` | Zotero 11 only, after first fixture tab and before stop respectively | Second main window via Reader, original window set after reader.close() | offline state, use run.start and collect after close |
| `offline.js` | After plugin-player/541-base.js and plugin-lifecycle/update-db.js on an empty offline READY | Loopback Compatible, optional Kokoro, synthetic WAV, cache off | issue in state, fixturesDir |
| `stop.js` | Before plugin-player/541-close.js with finish true | Holds released, reader windows closed, Providers off | same state |
| `positions-gate.js` | Before baseline and after reinstall | Both hashes match, clean startup, folder off, idle and muted | — |
| `standalone-attachment-teardown.js` | [Auto-scroll](../auto-scroll/README.md) and [Highlight](../highlight/README.md) only | Fixture gone, exact tables, fetch restored | — |
| `flw-idle.js` | After teardown, before reinstall | Both fixture Providers off, transports idle | — |
| `flw-audit.js` | After the same XPI passes the gate again | Preferences and flags restored, no readers or rows | — |

# Shared runner and kit steps

[Checklist index](../../README.md) · [All scripts](../README.md) · [Tester workflow](../../../../.agents/zotero-tester.md)

Pass bare filenames with `kit` set to `_shared`. Keep runner state when
switching kits. [Player following](../player-following/README.md) uses
the same gate, idle and audit. Its [teardown](../player-following/flw-teardown.js)
also handles snapshot parents. Follow uses `flw-stage.js` here.
Highlight keeps `hl-stage.js` in its own kit.
[Document positions](../document-positions/README.md) and
[reading positions](../reading-positions/README.md) still share all
eight `positions-*.js` steps. Follow each kit's table. Move common
steps here only after successful execution.

## `restore-fix4.js` — the 2026-10-18 run's final restore (executed 2026-10-18)

Restores every pref of that run's private snapshot byte-identically (honoring each pref's
user-value flag: set or CLEAR), brings the `documentVoices.*` branch back to its snapshot set,
erases the run's fixture items, closes the settings window, reselects the owner's tab and
minimizes the host. Run it with `run.start({ kit: '_shared', scripts: ['restore-fix4.js'], runId:
'<date>-<build>-restore-fix4>' })`; it reads its snapshot from `Zotero.ZoteroTTSRun.state.fix4Prefs`
(written by the run's baseline script) and `state.fix4RowsBaseline`. Known limit: a pref a live
reader re-persists (`extensions.zotero.reader.readAloudVoices`) can be re-written by the owner's
open reader after the restore — the snapshot stays in the run state for a second pass with the
tab closed. A closed settings window can also flush its preference bindings over a restore —
close it first, restore last, and touch nothing after.

## `00-acceptance-baseline-269-276.js` — focused verification baseline (executed 2026-11-30)

Snapshots only the named prefs needed for issues #269–#276 into the in-memory
`Zotero.ZoteroTTSRun.state.acceptance269276`; reads the dedicated test WebDAV
URL from `params.secretsFile`, suspends all folder/sync/upload switches,
mutes, enables the debug store, minimizes Zotero and confirms no transports
are pending. Secret-bearing prefs stay in run state and never reach the
result. Run with `run.one({ root, kit: '_shared', script:
'00-acceptance-baseline-269-276.js', params: { secretsFile } })` before the
candidate install. Observed on the focused pass: URL matched, switches off,
no pending work, volume 0, position rows 0, no reader tabs, host minimized.

## `99-final-audit-269-276.js` — final restoration/error audit (executed 2026-11-30)

Rechecks startup, WebDAV destination/switches, pending transports, volume,
position rows, readers, settings windows, named pref values, voice-list pref
and window state; reads the debug log and error ring, then restores the debug
store. Effective values and states restored. Two explicit false-by-default
WebDAV user-value bits were dropped by Gecko. Audit returned `ok: false`:
one additional untagged dead-object error appeared during the final PDF reader
open (see the PDF footnotes kit); no plugin-prefixed error line was present.

## `run.js` — Zotero runs a kit's scripts from disk

The scripts of a kit never pass through the tester's context: one
`zotero_execute_js` call loads the runner and starts a group, later calls
collect the results. Chrome scope; `root` is this checkout's absolute path
with forward slashes (the runner normalizes it on Windows, but the load
line below has to do its own — see the Windows bullet).

```js
// 1. Load and start (returns at once).
const root = 'C:/Users/xujia/orca/workspaces/zotero_plugin_tts/bug';
const file = p => (Zotero.isWin ? p.replace(/\//g, '\\') : p);
const run = (0, eval)(await IOUtils.readUTF8(file(root + '/test/zotero-dev/scripts/_shared/run.js')));
return run.start({
  root,
  kit: 'voice-switch',                       // or dir: '<absolute folder>' for .tmp probes
  scripts: ['native-00-startup-diagnostic.js', 'native-01-baseline-snapshot.js'],
  runId: '2026-09-14-1.12.8-beta-voice-switch',   // <date>-<build>-<kit>; the results folder
  params: { fixtureTitle: 'ztts 2026-09-14 A' },  // anything the scripts should read
  stopOnError: true,                         // a failure stops the pass (the default)
});
```

```js
// 2. Collect, through the handle the load left on the global — no second disk read.
//    Wait up to 7 s for the group to finish and return every result from index 0 on;
//    call again with the last index seen until done.
return Zotero.ZoteroTTSRun.api.wait('2026-09-14-1.12.8-beta-voice-switch', 7000, 0);
```

| Call | Does | Returns |
| --- | --- | --- |
| `start({ root, kit \| dir, scripts, runId?, params?, stopOnError? })` | Starts the scripts in order, in the background; refuses while another run is busy | `{ started, runId, total, dir }` |
| `wait(runId, ms = 7000, from = 0)` | Waits up to `ms` for the run to finish, then answers | `{ done, stopped, index, total, dir, results[from…] }`, each result `{ index, name, ms, error, result }` with `result` capped at 2,000 characters |
| `one({ root, kit \| dir, script, params? })` | Runs one script inside the call — only for one that finishes well under the window | that script's entry |
| `status()` | Every run this Zotero process has seen, the shared params, the state keys. The params outlive runs and can hold an earlier kit's voice id (a `preferId`): do not call it into a transcript; read the one field you need instead (2026-11-01) | summary |
| `reset()` | Forgets finished runs and clears `state`; `params` and a run in progress are left alone | `{ busy, runs }` |

- **A long group.** `wait` returns `done: false` with what has finished;
  rather than polling every 7 s, run `sleep 60` in the background with the
  Bash tool (the harness wakes you when it exits) and collect once. A wait
  issued in the same call as `start` is what proves a group is still
  running — between two bridge calls a dozen seconds can pass.
- **Results on disk.** Every script's full result is
  `.tmp/zotero-dev/<runId>/results/<script>.json` (`index`, `name`, `ms`,
  `error`, the whole `result`), and `run.json` beside them holds the run
  with the capped results; read a file only for a row that failed or
  surprised you. `.tmp/` is gitignored.
- **A script** is an expression whose value is a JSON string or a promise
  of one — the `(async () => { … return JSON.stringify(out); })()` every
  kit script already is; a top-level `return` is wrapped as the bridge
  wraps it. It reads its inputs from `Zotero.ZoteroTTSRun.params` (`root`,
  `fixturesDir`, `tmpDir`, `runId`, and whatever `start` was given) and
  keeps what later scripts need in `Zotero.ZoteroTTSRun.state` (a fixture's
  item id, a snapshot); it hard-codes no path and no item id. A script that
  waits on Zotero (playback, a listing) may take longer than the window:
  under the runner only the whole group is limited, by nothing.
- **Errors.** A throw sets the entry's `error` and stops the group by
  default. Check each script's parsed `result` too. A returned error
  or failed check does not trigger `stopOnError`. Clean up before reset.

### Limits

- **Windows.** The runner normalizes forward slashes for `IOUtils` and
  `PathUtils`. Use `file()` above for the initial disk read.
- **Bridge.** A bare `undefined` can mean a throw or a 30 s timeout.
  Check `zotero_read_errors` for a throw. On 2026-09-14 a 12 s call
  returned and a 35 s call timed out. Keep `wait` at 7,000 ms.
- **Concurrency.** While a group runs, `start` and `one` refuse new work.
  A standalone `one` does not mark the runner busy. Await each call.
  Keep state until cleanup and audit finish, even after a timeout.
- **Single steps.** `one` writes `.tmp/zotero-dev/one/results/<script>.json`
  over the previous result. It leaves `params.runId` unchanged and
  has no `status()` entry. Use a group for scripts that need a run ID.
- **Chrome scope.** Use `Zotero.ZoteroTTS.diagnostics.*` to see the
  plugin sandbox. Runner state lives on the Zotero global until reset
  or restart. Results remain on disk.

## Runs

| Run | What it verified | Observed |
| --- | --- | --- |
| 2026-09-14, Zotero-TTS 1.12.7, Zotero 10.0.2-beta.9 | The runner's first pass: a group of five probes from disk (`dir`), the 2,000-character cap and the full results on disk, a 12 s script under the runner, a throw stopping the run and `stopOnError: false` carrying on, a top-level `return`, `params`/`state`, `one`, `status`/`reset`, a start while busy | All nine PASS after one fix — the load line needed `file()` (see the Windows limit). `start` 0 ms while a 12 s script ran; group of five done in 10 ms total, results 1,925 / 2,032 / 4,979 / 1,800 / 1,553 chars, the two over 2,000 capped to 2,000 + the suffix in `wait`, whole on disk; throw run `stopped: true` with two entries, `stopOnError: false` three; `params.root` back with backslashes, `state.x` 41 → 42 across scripts |
| 2026-11-30, Zotero 10.0.9, 1.17.4 before install | Focused acceptance baseline for #269–#276 | 30 startup steps ok on 1.17.4; test URL matched; all four WebDAV switches off; transports quiet; volume 0; no readers; position rows 0; host minimized |

2026-12-29 beta4, Zotero 10.0.11. Both offline steps passed #551 and #561. Use issue from the assigned case. Reinstall the pinned build for memory tombstones, verify both hashes, startup, isolation and hooks, then run plugin-lifecycle/update-audit.js. Inspect injected failures separately. Results in [#551](https://github.com/xujialiu/Zotero-OpenReader/issues/551#issuecomment-8174206511), [#561](https://github.com/xujialiu/Zotero-OpenReader/issues/561#issuecomment-8174207452).

For the offline cases use a fresh runner state each time. Ping, list, verify the installed hashes and startup, then run plugin-player/541-base.js with issue 551, 561, 595, 620, 575, 604 or 598. Run plugin-lifecycle/update-db.js and offline.js. For 541 use the plugin-player steps directly after update-db. Require a clean isolated baseline and inspect each inner result.
After the case run stop.js then plugin-player/541-close.js (598 uses document-positions/linked-close.js instead), finish true. Require zero table rows. Clear residual memory counts with the same-package reinstall. Confirm startup, both hashes, guard ownership, folder off and volume zero. Run plugin-lifecycle/update-audit.js and reset only after restoration. Keep System off during the case and verify its original value and user flag after audit.
2026-12-29 beta5 Zotero 11.0. offline.js and stop.js passed on the assigned cases 2–8. window11.js and close-window11.js passed on #561 and #598. Focus the original main window and collect close through the disk runner. Verify System true with its original user flag after each case. Results in [#551](https://github.com/xujialiu/Zotero-OpenReader/issues/551#issuecomment-8174206511), [#561](https://github.com/xujialiu/Zotero-OpenReader/issues/561#issuecomment-8174207452), [#595](https://github.com/xujialiu/Zotero-OpenReader/issues/595#issuecomment-8174209733), [#620](https://github.com/xujialiu/Zotero-OpenReader/issues/620#issuecomment-8174210497), [#575](https://github.com/xujialiu/Zotero-OpenReader/issues/575#issuecomment-8174211888), [#604](https://github.com/xujialiu/Zotero-OpenReader/issues/604#issuecomment-8174333337), [#598](https://github.com/xujialiu/Zotero-OpenReader/issues/598#issuecomment-8174332801).
