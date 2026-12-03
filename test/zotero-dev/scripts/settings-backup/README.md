# Scripts: Settings backup: the file, this computer's copy on the server, the pane's groups

[Case](../../cases/settings-backup.md) · [Checklist index](../../README.md) · [All scripts](../README.md) · [Tester workflow](../../../../.agents/zotero-tester.md)

Items 3.21, 6.6–6.9, 6.22–6.23 and 6.30–6.31 of the checklist, under their
original numbers. In the focused 2026-12-03 run the dedicated test URL matched
but returned 401 with no auth fields; after isolation was confirmed all
functional WebDAV work used this case's authenticated, memory-only loopback
DAV fixture. No owner's folder or credentials were used.

| Script | What it checks | What it expects | Params it reads |
| --- | --- | --- | --- |
| `21-slow-upload-second-change.js` | Item 6.21 (#204): stub in hold mode (hold=14); the pane always closed and reopened (never reuse one across an install); folder off → URL at the stub → Enable; autoUploadSettings on, the other two off; 45 s settle (the webdav.* writes arm the auto-upload too — one held PUT); t=0 change `readAloud.speedPercent` (+1 from its current value), t≈13 s change `readAloud.sentenceDelayMs` (+500); waits for the second PUT; reads both PUT bodies from the stub's files; stats; then 2 quiet minutes | PUT1 at t0+~10 s, PUT2 at PUT1+≈14 s (the hold — within a second of PUT1's answer); body1 holds change 1 only, body2 both; `uploads` +2, `pending` false, `lastOutcome` ok; nothing after PUT2 | `stubPort`, `stubLog` |
| `22-slow-upload-cleanup.js` | The case's cleanup: the two trigger prefs back, the switch off, the test URL back, confirmed | all true | — |
| `22-23-local-dav-roundtrip.js` | Items 6.22 (#270) and 6.23 (#272): timer fires after auto-upload turns off; re-enable plus edit; document-only replacement save, follow-up edit and compound backup snapshot round trip | Off timer: uploads 6→6, pending false, no PUT. Re-enable + edit: 6→7, one PUT, pending false, outcome ok. Document save and edit each +1 upload; row and global replacement preserved; snapshot round trip 1 global + 1 document row; local file removed | `serverBaseURL`, `localDavURL`, `replacementsFixturePath`; reads `_shared` acceptance baseline |
| `23-30-restore-and-sync-equivalent.js` | #293: GET a server backup, parse and apply with the beta3 `settings-backup` core, then enable the next settings sync | backup GET 200; applies speed125/volume75 over local speed125/volume50; both stamps outrank older remote 150/80; next sync pushes both, remote 125/75 | `params.backupCoreBundlePath`; `state.settingsCasesBaseline` |
| `24-294-enable-backup-baseline.js`, `24b-294-backup-baseline-after-reinstall.js` | #294 baseline: enable the server backup, wait for its initial snapshot and verify the per-machine file listing | one successful baseline machine PUT; upload idle, file listed | `state.settingsCasesBaseline.machineFilename` |
| `25-294-verify-voice-backup.js` | #294 voice half: read the machine backup after remote Document voice adoption schedules an upload | uploads +1; backup record is System Moira with the incoming timestamp | `state.settings294Voice` |
| `26-294-verify-replacement-backup.js` | #294 replacement half: read the machine backup after remote Document replacements adoption schedules an upload | uploads +1; voice and replacement rows retain their incoming timestamps | `state.settings294Voice`, `state.settings294Replacement` |
| `99-final-restore-all-targeted.js`, `99b-final-branch-audit.js` | Multi-case cleanup and read-only branch audit: erase generated items, restore named prefs and voice memory, clear loopback files, restore WebDAV URL/flags, minimize | native position rows 0; loopback fileCount 0; original values restored; local shared Positions remain by design | `state.isolate`, `state.settingsCasesBaseline`, `state.voicePrefsBaseline` |
| `../settings-sync/dav-settings-cases.mjs` | Authenticated loopback DAV collection for sync/backup plus controlled GET hold/fail, file staging/release/clear, metadata-only stats | Host self-test: 401 without auth, 207 with auth, GET404, stage/hold/release 200, fail503, clear 0 files; per-process credentials in a private mode-0600 OS temp file | `node test/zotero-dev/scripts/settings-backup/dav-memory.mjs` |

For 6.30, bundle the matching checkout's `src/core/settings-backup.ts`
with esbuild using `--bundle --format=iife --global-name=OpenReaderSettingsBackup`.
Write it outside the repository with `--outfile` and pass its absolute path as
`backupCoreBundlePath`.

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
  it prints a loopback port and a path to its private temporary credentials
  file, then keeps backups in memory. The file is deleted when the server
  stops. The `__admin` endpoints are bound to `127.0.0.1` and expose only
  request metadata and file sizes.
- The 2026-12-03 Zotero run used a prior nonsecret disposable loopback pair;
  after restoration the fixture was changed to per-process credentials in the
  OS temp file. The server revision was self-tested locally, but the updated
  `00c` credentials-file reader was prepared, not rerun against Zotero.
- `00c-loopback-destination.js` reads the credentials file path from its
  runner params; it never prints the values. Current dynamic-credential
  fixture revisions were prepared after the live pass and not re-run; the
  live pass used only a nonsecret, disposable loopback pair.
- #293 used the allowed source-backed `applyBackup` equivalent after a server
  GET; it did not open the settings pane, native FilePicker, or native prompt.
  The Settings pane's voice list can query account services, so it was not
  opened under the no-account-query constraint. Human dialog coverage remains
  NOT TESTABLE through the bridge.
- The host transport test for #279 restores backup A over synced values B
  with the clock behind B. It checks document records on both sides. The
  native restore dialogs require a human check.

## Runs

- 2026-12-01, 1.17.5-beta2. The host restore and sync regression passed.
  Live checks covered WebDAV isolation only. [Issue #279](https://github.com/xujialiu/Zotero-OpenReader/issues/279#issuecomment-7302389203).

| Run | Build | What it verified | Result |
| --- | --- | --- | --- |
| 2026-10-17 | 1.16.12-beta (`fix/webdav-folder` @ 0b6f4d1, xpi sha256 `4ce0983f…`), Zotero 11.0-beta.1 | Item 6.21: PUT1 at t0+10.2 s (held 14 s), PUT2 at t0+24.2 s (PUT1+14.03 s); body1 149/700, body2 149/1200; uploads +2 (4=2+2), pending false, lastOutcome ok; quiet 3.9 min after PUT2 | PASS (first attempt failed on a dead-timer instance, see limits) |
| 2026-11-30 | 1.17.5-beta (XPI SHA-256 `a67f99e6…`), Zotero 10.0.9 | Items 6.22–6.23 (#270/#272) | PASS on local in-memory DAV. Disable-before-fire uploaded nothing; re-enable plus edit produced one PUT. Document-only save and follow-up edit each produced one PUT; replacement rows survived the round trip. |
| 2026-12-03 | 1.17.7-beta3, Zotero 10.0.9, installed bundle SHA-256 `6c9a5b2b…` | #293 PASS by source-backed server-restore equivalent: speed125/volume75 restored, both stamps outranked remote 150/80, next settings sync pushed 2 keys and remote readback was 125/75. #294 PASS: remote Moira voice and replacement record each triggered one machine backup upload with the incoming timestamp. Loopback files emptied; native rows 0. Gecko dropped user-value bits for default-false WebDAV folder/settings/backup switches, but their effective false values matched baseline. | [#293](https://github.com/xujialiu/Zotero-OpenReader/issues/293#issuecomment-7371175586) · [#294](https://github.com/xujialiu/Zotero-OpenReader/issues/294#issuecomment-7371176062) |

[1.17.5-beta verification record](https://github.com/xujialiu/Zotero-OpenReader/issues/272#issuecomment-7271019872).
