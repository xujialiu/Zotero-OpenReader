# Scripts: Settings backup: the file, this computer's copy on the server, the pane's groups

[Case](../../cases/settings-backup.md) · [Checklist index](../../README.md) · [All scripts](../README.md) · [Tester workflow](../../../../.agents/zotero-tester.md)

Items 3.21, 6.6–6.9, and 6.22–6.23 of the checklist, under their original
numbers. Remote checks use the dedicated test destination, never an owner
folder. The focused #270/#272 run uses a local in-memory DAV store because
the disposable profile had no test credentials; its stored files are deleted
before cleanup.

| Script | What it checks | What it expects | Params it reads |
| --- | --- | --- | --- |
| `21-slow-upload-second-change.js` | Item 6.21 (#204): stub in hold mode (hold=14); the pane always closed and reopened (never reuse one across an install); folder off → URL at the stub → Enable; autoUploadSettings on, the other two off; 45 s settle (the webdav.* writes arm the auto-upload too — one held PUT); t=0 change `readAloud.speedPercent` (+1 from its current value), t≈13 s change `readAloud.sentenceDelayMs` (+500); waits for the second PUT; reads both PUT bodies from the stub's files; stats; then 2 quiet minutes | PUT1 at t0+~10 s, PUT2 at PUT1+≈14 s (the hold — within a second of PUT1's answer); body1 holds change 1 only, body2 both; `uploads` +2, `pending` false, `lastOutcome` ok; nothing after PUT2 | `stubPort`, `stubLog` |
| `22-slow-upload-cleanup.js` | The case's cleanup: the two trigger prefs back, the switch off, the test URL back, confirmed | all true | — |
| `22-23-local-dav-roundtrip.js` | Items 6.22 (#270) and 6.23 (#272): timer fires after auto-upload turns off; re-enable plus edit; document-only replacement save, follow-up edit and compound backup snapshot round trip | Off timer: uploads 6→6, pending false, no PUT. Re-enable + edit: 6→7, one PUT, pending false, outcome ok. Document save and edit each +1 upload; row and global replacement preserved; snapshot round trip 1 global + 1 document row; local file removed | `serverBaseURL`, `localDavURL`, `replacementsFixturePath`; reads `_shared` acceptance baseline |
| `dav-memory.mjs` | Loopback DAV collection for the focused timer and backup checks; stores machine backup JSON in memory only; admin stats expose counts/row metadata, never the body | PROPFIND 207 collection; PUT/GET/DELETE on a fresh per-machine file | `node test/zotero-dev/scripts/settings-backup/dav-memory.mjs` |

## Limits

- The stub logs a request at receive time, so a held PUT's answer is never
  logged: "within a second of the first one's answer" is measured as the gap
  between the two PUTs (≈ the hold). A stats read before PUT2's answer shows
  `pending` false but `uploads` short by one — read the stats after the hold.
- The webdav.* writes arm the auto-upload (only the sync filters them), so
  every setup fires one PUT ~10 s later; the settle must outlast
  debounce+hold (45 s at hold=14).
- **Run this item on an install-path instance.** On 2026-10-17 the first
  attempt ran on the instance an `addon.enable()` had created after the
  webdav-shutdown item 2's `addon.disable()`: its debounce timers never
  fired (pending armed, no PUT for 10+ minutes, no error, pokes still ran)
  and the attempt failed on the upload counters, not on #204. After an
  in-place `zotero_plugin_install` the identical flow passed. See the
  webdav-shutdown kit's limits.
- The focused #270/#272 run confirmed the configured test URL matched, but
  both WebDAV credential fields were empty and a read-only probe returned an
  authentication refusal. The new timer and document-backup checks therefore
  use only the local in-memory DAV store; no remote test credentials were
  substituted. Native Restore dialogs were not opened. Gecko also dropped
  the user-value bits for `webdav.enabled` and `webdav.autoUploadSettings`
  when their explicit `false` values matched the declared defaults; effective
  values, switches, destination, pending work and local files were restored.
- To reproduce #270/#272 without `.tmp`, start `dav-memory.mjs` from this kit;
  it prints a loopback port and keeps backups in memory. It never logs or
  writes the backup body to disk.
- The host transport test for #279 restores backup A over synced values B
  with the clock behind B. It checks document records on both sides. The
  native restore dialogs require a human check.

## Runs

- 2026-12-01, 1.17.5-beta2. The host restore and sync regression passed.
  Live checks covered WebDAV isolation only. [Issue #279](https://github.com/xujialiu/Zotero-OpenReader/issues/279#issuecomment-7302389203).

| Run | Build | What it verified | Result |
| --- | --- | --- | --- |
| 2026-10-17 | 1.16.12-beta (`fix/webdav-folder` @ 0b6f4d1, xpi sha256 `4ce0983f…`), Zotero 11.0-beta.1 | Item 6.21: PUT1 at t0+10.2 s (held 14 s), PUT2 at t0+24.2 s (PUT1+14.03 s); body1 149/700, body2 149/1200; uploads +2 (4=2+2), pending false, lastOutcome ok; quiet 3.9 min after PUT2 | PASS (first attempt failed on a dead-timer instance, see limits) |
| 2026-11-30 | 1.17.5-beta (XPI SHA-256 `a67f99e6…`), Zotero 10.0.9 | Items 6.22–6.23 (#270/#272) | PASS on local in-memory DAV. Disable-before-fire uploaded nothing and cleared pending; re-enable plus edit produced one PUT. Document-only save and follow-up edit each produced one PUT, both replacement lists survived the snapshot round trip; no file remained. Two default-false user-value bits were dropped by Gecko (limits). |

[1.17.5-beta verification record](https://github.com/xujialiu/Zotero-OpenReader/issues/272#issuecomment-7271019872).
