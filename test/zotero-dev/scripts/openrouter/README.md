| Script | Check | Expected observation | Parameters |
| --- | --- | --- | --- |
| 00-baseline.js | Private snapshot, sync, volume, fixture, debug | Folder off, transports idle, volume 0, 0 rows, inactive paused System fixture | key |
| 01-build.js | Installed ZIP entry and startup | SHA-256 matches candidate bundle, 32 steps OK, no failures, folder off | — |
| 02-pane.js | Installed pane and empty-key Test connection | 1 disc-masked input, Enable, Test connection, localized ? help, missing key, disabled Provider | — |
| 03-idle.js | Dummy catalog setup and idle popup flag | System and OpenRouter listed, inactive and paused | key |
| 04-provider.js | Reopen idle popup if necessary and choose OpenRouter | Open, draft, unchanged document, 36 en-US voices | — |
| 05-picker.js | Select Multilingual, search Model then speaker, click scoped option | 2,450 voices, 45 collapsed groups with prices, 63 then 2 hits, unchanged until pick, exact manual ID matches Player and manager | — |
| 06-restore.js | Close, erase disposable fixture and restore preferences | No readers, Library selected, minimized, no mismatch | key |
| 07-audit.js | Check settings, sync, rows, errors and debug | 12 exact values and flags, 0 rows, folder off, no running sync, debug restored | — |

## Before starting

- Follow the [case](../../cases/openrouter.md) and [shared runner](../_shared/README.md).
  Ping the READY session first. Use only the session helper and run.one with
  kit openrouter, checkout root and params.key set to the disposable attachment key.
  Use one selected reader titled OpenRouter #411 fixture-a with a saved, listed
  English System voice. Cleanup erases this attachment.
- Check baseline before continuing. Close old preferences, confirm both transports
  quiet, list/install/list and check synchronous startup before 01. Compare its hash
  with the candidate's content/zotero-tts.js. Open preferences before 02.
- Run 03–05 in order. Opening through the normal start command can play speech.
  Use the idle popup flag only. No previews, pricing clicks or real keys.
  Run 06 and 07 even on failure, check console errors and reset the runner.
  Catalog counts and first match can change.

## Run and limits

2026-12-26, #411, 8fed6dd, Zotero 10.0.11, Zotero-OpenReader 1.17.10-beta.
All scripts last executed here. Baseline and items 1–2 PASS, restoration confirmed.
[Verification table](https://github.com/xujialiu/Zotero-OpenReader/issues/411#issuecomment-8086241583).
Installed bundle b6011d0fbb4aaca14c1588cf97733769b67d6b4e6f4f444efd118dcae0a5be30.
The manager initially had no voice after upgrade. The first guard stopped before
writes and was revised to use the saved System choice. Restoring the window alone
did not open the frame. Closing and reapplying the idle popup flag after listing
did. Both searches left the saved record intact. The selected ID was
openrouter::assemblyai/assemblyai-tts-1#aai-antonioluis in all three places.
System listing timed out once again after upgrade, then listed 194. Zotero's
reader logged a null selectableAnnotations error. No dead objects.
