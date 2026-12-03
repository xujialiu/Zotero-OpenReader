# Scripts: Settings sync over WebDAV (issue #68, 1.11.7)

[Case](../../cases/settings-sync.md) · [Checklist index](../../README.md) · [All scripts](../README.md)

| Script | What it checks | What it expects | Params / state it reads |
| --- | --- | --- | --- |
| `00-isolate-and-baseline.js` | Pre-install snapshot of named prefs/user values, transports, host and errors; `preflightOnly` sets only test-config URL/auth and all WebDAV switches off, then probes one read | URL match; username/password set/length only; 401 recorded with no file created; volume 0; host minimized | `preflightOnly`; writes `state.isolate`, `state.testWebDAVStatus` |
| `00b-post-install-and-build-proof.js` | After the in-place install: isolation re-asserted (an upgrade may move switches), transports settled, and the build proved by its mechanism — Fish Speech at the default Address held (issue #184) | switches still test-url/suspended/switch-on; `heldSectionsAtDefaultAddress` contains `"fishspeech"`; the address change's own sync `pushed 0`, `uploaded false` | `state.isolate`, writes `state.buildProof` |
| `00c-loopback-destination.js` | After 401: point the disposable profile at the case's authenticated in-memory DAV fixture and verify effective PROPFIND with all transports off | effective URL matches; PROPFIND 207; fixture empty; folder enabled only after its local endpoint check | `loopbackURL`, `credentialsFile` (temp-file adapter host-tested after live run) |
| `00d-safe-system-voice.js` | Snapshot `readAloud.memory` and `readAloud.defaultVoice`; select a listed local System voice before a player opens | System enabled on macOS; Daniel listed; memory/default voice `system::…Daniel`; volume 0 | state `voicePrefsBaseline`, `freeSystemVoice` |
| `00e-local-system-voice-ids.js` | Local inventory of Daniel/Moira/Samantha IDs, no sample | 194 local voices on macOS; the three IDs returned | — |
| `00f-loopback-control-health.js` | Local-only `/__stats` health check; no bodies or credentials | HTTP 200; file/pending counts only | — |
| `01-prepare-settings-cases.js` | Snapshot dynamic document-voice/replacement branches and settings-file baseline; suspend position sync | target voice Samantha, no replacement record, shared-settings file absent; settings sync/backup/positions off | `state.settingsCasesBaseline`, `settingsCaseTarget` |
| `02-seed-settings-and-remote-voice.js` | Seed local settings once, then stage a newer synthetic System Document voice | switch-on sync `ok`; remote voice item staged; no provider/audio call | — |
| `03c-reset-after-wrong-trigger.js` | Recovery from an incomplete held-GET setup: folder off, restore dynamic branches/speed/syncState, delete shared file | shared file absent; Document voice and speed baseline restored; WebDAV off | recovery-only; reads isolate/settings-case baselines |
| `04b-291-disable-before-release.js` | #291: hold the folder-on GET, disable folder, change Global speed, then release | old voice kept; speed 125 stays local; remote speed absent; zero shared-file PUTs after disable | synthetic System voice key; loopback hold |
| `05-291-disable-reenable-held.js` | #291: hold old reply, disable/re-enable folder, release it, then release the new generation's held reply | old reply discarded while local stays Daniel; new reply applies Samantha; only the enabled generation PUTs | peer voice A/B; loopback holds |
| `06-292-fail-get-edit-after-five-seconds.js` | #292 setup: one 503 on shared-settings GET, edit speed after 5 s, no further user trigger | 503 confirmed; edit at +5.033 s; service auto-answers after the one-shot failure | loopback fail-once control |
| `07-292-observe-automatic-retry.js` | #292: wait for the scheduled retry and verify shared file | one retry GET at +60.163 s, one PUT, remote speed 125 with the local stamp, pending false | runner group; no tab/edit trigger |
| `08-294-adopt-remote-document-voice.js` | #294 voice half: stage a newer free System Document voice and trigger reader-open sync | adopted 1; local record has incoming timestamp; backup upload pending | `state.settingsCaseTarget` |
| `09-294-adopt-remote-document-replacements.js` | #294 replacements half: stage one remote Document replacements record and trigger reader-open sync | adopted 1; exact row and incoming timestamp local; backup upload pending | `state.settingsCaseTarget` |
| `10-item-6.22-craft-and-trigger.js` | Item 6.22, first half: writes `held.fishspeech` + a `held.zotero-standard` witness into `webdav.syncState`, crafts `fishspeech.baseURL`/`fishspeech.enabled` at `Date.now()+1000` by "tester", fires a switch-on trigger | trigger `adopted 0`, `deferred 0`, `pushed 0`, `uploaded false`; the prefs keep the default Address / false; `lastApplied` unchanged; after the trigger `held.fishspeech` gone, the witness kept | `state.isolate`, writes `state.item622` |
| `11-item-6.22-headers-push.js` | Item 6.22, second half: local `fishspeech.headers` change is stamped but never travels; then the Fish Speech prefs are restored and the crafted items removed | stamp ≥ the change; the change sync `pushed 0`, `uploaded false`; no `fishspeech.*` item of this machine's at/after the stamp; the test value absent from the file; prefs back to snapshot; crafted items gone; the restores' sync settled | `state.item622`, `state.isolate` |
| `20-item-6.25-faster-clock.js` | Item 6.25: crafts `readAloud.volume` 120 at `Date.now()+60000` by "tester", triggers the adoption, then sets 80 within the minute | clean trigger `adopted 0`; adoption `adopted 1`, stamp = crafted ts, pref 120; after 80 the stamp = crafted ts + 1; the change sync `adopted 0`, `pushed 1`; pref stays 80; `sharedSettings()` shows 80 at crafted ts + 1 by this machine | writes `state.item625` |
| `30-item-6.26-preset-values-masked.js` | Item 6.26: crafts legacy `openai.presetValues` (JSON object with the made-up key) and `openai.apiKey` in the file, calls `sharedSettings()`, removes them; no trigger in between | both items listed as `<N chars>`; the made-up key absent from the whole output; file clean again | — |
| `90-restore-and-final.js` | Cleanup, last: local prefs restored (read-back each), the restores' syncs settled, the shared file back to its baseline text (byte-identical), `webdav.syncState` byte-exact, then the owner's WebDAV configuration and the suspended switches, effective destination match, settled on the original, debug store back, error ring delta, host minimized | every `ok` true; `fileRestored.byteIdentical`; `syncStateRestored.byteIdentical`; `effectiveDestinationMatchesOriginal`; `allRestored` true | `state.isolate`, `state.fileBaselineText` |

## Before you start

- Bridge up (`zotero_ping`), build under test installed only **after** `00`
  has run — it settles the previous build's transports first. `runId`
  `<date>-<build>-settings-sync`; the provider-check kit runs inside the same
  state (its own `runId`) and this kit's `90` cleans up for both.
- The dedicated test WebDAV configuration in `~/.secrets/Zotero-TTS/
  test_webdav.txt`. In this run it contained only the URL and no auth fields;
  with every switch off, the credential-free read returned HTTP 401 and
  created no file. After that isolation check, use this kit’s
  `dav-settings-cases.mjs` on `127.0.0.1` with per-process credentials in a private
  mode-0600 OS temp file outside the repository; never reuse profile
  credentials. The fixture stores bodies in memory and logs no headers or file content.
- The switch under test `webdav.syncSettings` is ON for the items;
  `webdav.syncPositions` and `webdav.autoUploadSettings` are suspended until
  `90` restores them last.
- No active Read Aloud session anywhere (an open session defers the
  provider-section items). The opener mutes `readAloud.volume` to 0; item
  6.25 legitimately raises it (120 → 80) and only `90` restores it.
- Item 6.22 runs with `fishspeech.baseURL` at its default
  `http://localhost:8080` — on a profile whose real Address is public (this
  one), `00b` sets it and `90` restores it; `heldSections` then reads
  `["fishspeech"]` alone (this profile's `local`/`compatible` addresses are
  public, so those sections are not address-held here).
- Triggers are the sync switch toggled off→on in-script (a `switch-on` poke);
  no fixtures, no reader opens. Quiet periods are 10 s — the scripts wait
  them out, so `11`/`20` belong in a runner group; `one()` only for the
  scripts that finish well under the bridge's 30 s (`00b`, `10`, `30`, `90`).

Start `node test/zotero-dev/scripts/settings-sync/dav-settings-cases.mjs`
for the controlled GET cases. Pass the reported port in `loopbackURL` and the
private file path in `credentialsFile`. The scripts use this URL for both
WebDAV and the fixture controls.

## Limits

- `00` throws and stops when the test configuration is unavailable or its
  destination does not match. A 401 after isolation is the only fallback
  condition used here; no request was made to the owner's WebDAV.
- The crafted legacy items of 6.26 must not see a sync (one would derive
  `openai-official.*` from them): `30` crafts, reads and removes them in one
  script with the transport quiet.
- 11 and 20 were executed 2026-10-18 with the machine id hard-coded and were
  converted afterwards to read it from `diagnostics.settingsSync()` — that
  conversion has not been re-executed.
- A preliminary #291 held-GET attempt released while the folder was still on;
  that normal sync applied the staged Moira voice and was not counted. The
  local voice, sync state and shared file were restored before the passing
  disable/re-enable runs. A separate held request was cancelled and logged
  `No reply from http://127.0.0.1:59834/dav/ within 15 s.` when the next
  setup step was delayed; the final bounded sequences received HTTP 200.
- One earlier `Zotero.ZoteroTTS.diagnostics.zoteroVoices()` probe also sampled
  its first voice, Standard Voice 1: 35,372-byte `audio/mpeg` sample, one
  metered request at volume 0. It returned no HTTP status. No further account,
  credit, or metered probes were made; subsequent narration used local System.
- Gecko dropped the original user-value bits for default-false
  `webdav.enabled`, `webdav.syncSettings`, and `webdav.autoUploadSettings`
  when restored to false. Their effective values match the snapshot; the
  other named prefs and values/user flags matched exactly.
- The loopback server's per-process credential-file revision was host-self-
  tested after the Zotero run (401 without auth; 207 with auth; stage/hold/
  release/fail/clear passed). The live run's earlier `00c` revision used a
  nonsecret disposable pair; the temp-file reader and the health probe passed a Node host test on a
  fresh random port after restoration. The parametrized replay was not
  repeated in Zotero.

## Runs

| Run | Build | Items | Result |
| --- | --- | --- | --- |
| 2026-10-18 | 1.16.12-beta2 (issues #184, #205, #203) | opener, build proof, 6.22 (both halves), 6.25, 6.26, cleanup — table on the closing comments of #184, #192, #193, #205 and #203 | all PASS |
| 2026-12-03 | 1.17.7-beta3, Zotero 10.0.9, installed bundle SHA-256 `6c9a5b2b…` | #291 both halves PASS; #292 PASS; #293 PASS by server GET + source-backed `applyBackup` equivalent (no FilePicker); #294 voice and replacements PASS. Loopback files empty, native rows 0, profile settings restored; two local shared EPUB items and five tombstones remain by design for main disposal. | Full result returned to main session; no issue comment by tester [#291](https://github.com/xujialiu/Zotero-OpenReader/issues/291#issuecomment-7371174497) · [#292](https://github.com/xujialiu/Zotero-OpenReader/issues/292#issuecomment-7371175114) · [#294](https://github.com/xujialiu/Zotero-OpenReader/issues/294#issuecomment-7371176062) |
