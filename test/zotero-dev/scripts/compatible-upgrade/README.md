| Script in execution order | Check | Expected | Params |
| --- | --- | --- | --- |
| 00-baseline-isolate.js | Startup, private snapshot, HTTP and notice observers | 1.17.7, 30 ok, idle, folder off, volume and rows zero, minimized | none |
| 01-seed-item1.js | Synthetic conflict, mul choices, two favorites | seed and untouched true, no user Model | none |
| 03-migration-verify.js | After first install, startup and migration | 32 ok, official and conflict true, opacity 1, official setup, scoped default, unavailable manual document at 12, both favorites | none |
| 03b-arm-reinstall.js | Wait for dismissal and reset visibility count | opacity 0, stable | none |
| 04-reinstall-stable.js | After second install, migration and tiers | 32 ok, null report, stable, opacity 0, visible false, MiMo and Compatible only among the three | none |
| 05-browser-alloy.js | Navigate preferences and select Compatible tier and locale | one alloy, separate MiMo, no standalone OpenAI | none |
| 06-clear-key-lock.js | XUL Disable click then targeted preference clear | four editable fields, address locked with warning then unlocked, empty key, officialKey false | none |
| 99-restore-audit.js | Close, restore, detach observers and compare errors | 31 checked, no user value or flag mismatch, zero target requests, idle, minimized, no plugin errors | none |

## Before starting

- Use the [case](../../cases/compatible-upgrade.md) and a fresh
  disposable READY session. Use `node scripts/test-zotero.mjs call`
  with its session root for every call. Ping and list plugins first.
  Require closed settings, no readers, English UI, WebDAV off and
  volume zero.
- In `zotero_execute_js`, load the
  [shared runner](../_shared/README.md) by absolute path. Use
  `api.one` with `root` set to the disposable session root for result
  files, `dir` set to this absolute kit directory and `script` set to
  the indicated filename. Inspect each JSON result before continuing.
- After 01 and again after 03b use `zotero_plugin_install` with the
  absolute beta XPI path, then `zotero_plugin_list` and immediately the
  next script. Use `zotero_open_preferences` before 05.
- Keep the same process. Run 99 even on an interrupted pass after
  isolation. Read `zotero_read_errors` with output filtered to counts.
  The snapshot includes Provider and voice settings, TEST0306, marker,
  sync state, volume and last pane. Compare user bytes and flags,
  allowing changes in package defaults. Memory is restored last.

## Limits

An earlier session exited during the clear-key check. Its evidence was
discarded. The successful rerun checks the notice's opacity on a minimized
host, counts requests to the two fixture hosts and clears the key through
the preference service. Keyboard entry, playback, live service calls,
backup dialogs and WebDAV traffic are outside this case.

## Runs

2026-12-16 · [#306 verification](https://github.com/xujialiu/Zotero-OpenReader/issues/306#issuecomment-7766543515) ·
1.17.7 to 1.17.8-beta2 (`9077751`) on Zotero 10.0.10. All listed scripts
last executed in this run. Baseline and items 1–5 passed. See the report
for the error counts and coverage limits.
