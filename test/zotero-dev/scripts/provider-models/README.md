| Script | Check | Expected observation | Parameters |
| --- | --- | --- | --- |
| startup.js | After each plugin list | Matching version, 32 true, failed empty | root |
| baseline.js | Save prefs and debug state before upgrade | Only System enabled, no keys, WebDAV off, volume 0, no readers or Settings | root |
| close-pane.js | Close retained beta2 Settings after baseline | Closed, transport idle | root |
| isolation.js | After install and startup | folder false, volume 0, state 2 | root |
| menus.js | Navigate newly opened Settings | Three XUL menus, MiMo hint, Fish cost suffixes, All models then free before paid | root |
| missing.js | Click MiMo Enable | Missing key message, enabled false | root |
| commands.js | Enable via prefs and fire menuitem commands | Exact free ID then empty with All models text, changed Fish ID, both keys disabled | root |
| layout.js | Item 3, after opening fresh Settings, measure Fish, OpenRouter and MiMo key/menu pairs then Voices | All [left,right,width,height] equal [333,593,260,26] including long loading text and retry, [333,567,234,26] at 390px row width | root |
| paint.js | Item 3, in-memory 2× scans of OpenRouter and MiMo keys and menus plus Voices | [335,591,256,23] followed by top and bottom insets near 1.5px, scroll restored | root |
| fish-baseline.js | Item 4 before upgrade, extend private snapshot | Seven OpenRouter user flags false, no key, transport idle | root |
| fish-public.js | Navigate Settings and find Sarah in Fish Official | Public ID and live total, no credentials | root |
| fish-rows.js | Keyless Model commands, Manual click, link input and change | Two rows after Model, Official checked, Own disabled, link and Manual retained through All and HeyGen | root |
| fish-browser.js | Enabled dummy fixture, repeat edit and inspect tier and language buttons | Single Model has Sarah and Default voice, All prefixes both with Model | root |
| all-baseline.js | Item 5 before upgrade, snapshot Compatible | Empty Compatible, Fish s2.1-pro-free, no overrides or key, transport idle | root |
| all-menus.js | Inspect loaded menus, retry visible failures once | Fish All models then alphabetic free and paid groups, MiMo disabled with hint, populated OpenRouter | root |
| all-public.js | Optional anonymous OpenRouter GET on discovery failure | HTTP status, content type and number of entries | root |
| all-network.js | Optional channel diagnosis for status zero | Gecko status and name | root |
| all-edit.js | Fish native commands and Compatible input events, reopen Settings | All models then original Fish ID, custom Compatible ID survives reopening | root |
| all-reopened.js | Inspect OpenRouter after reopening | Count, label, disabled, status, retry hidden | root |
| cleanup.js | Close Settings and compare values and user flags | Restored flags and values except new default below, idle transport, original bounds and tab | root |
| fish-audit.js | Item 4 after cleanup, check seven OpenRouter defaults | Each [hasUserValue,matchesDefault] is [false,true] | root |
| audit.js | Compare new default and count fixture errors | Empty OpenRouter filter without user override | root |

Before starting

- Use the [case](../../cases/provider-models.md) and [runner](../_shared/README.md) one() through the READY helper only. Ping and list first. Use a fresh isolated disposable beta profile as above. Stop on unexpected baseline.
- Install beta2 after baseline, list and repeat startup immediately. Open preferences after isolation. Public catalog only. No documents, keys or playback.
- Keep runner state until cleanup and audit. Read errors and reset the runner. Compare the full menus result on disk if truncated.

- Item 3 starts on beta2 with Settings optionally open. Run startup, baseline and close-pane, install beta3, list, run startup and isolation, open preferences, then run layout, paint and cleanup. Read errors and reset. Use an empty profile, 800×600 Settings at 2× on macOS. Keep Settings rendered. Loading and retry are DOM simulations restored in finally.

- Item 4 only uses startup, baseline and fish-baseline on empty beta3. Install beta4, list, run startup and isolation. Open Settings, run fish-public and fish-rows, then use start/wait for fish-browser. Both editing scripts restore in finally. Run cleanup and fish-audit, read errors and reset. Never click a speaker or play control.
- In fish-rows each state contains Model, two row visibility flags, Official checked, Own disabled, Manual checked, field disabled, field matches link, pref matches link and Manual pref.

- Item 5 uses startup, baseline and all-baseline on empty beta4. Install beta5, list, run startup and isolation. Open Settings, run all-menus, optionally diagnose network failures, then run all-edit, all-reopened and cleanup. Read errors and reset. No Test connection or generation.

Limits and runs

- 2026-12-26, be5079c, beta4 to 1.17.10-beta5 on Zotero 10.0.11. Last run of startup, baseline, isolation, all six all-* scripts and cleanup. Item 5 PASS for Fish, Compatible and MiMo. Additional populated OpenRouter menu NOT TESTABLE. Initial load, Retry and reopen showed only All models. Anonymous channel returned NS_ERROR_NET_INTERRUPT (804b0047). All ten snapshots matched. Private report only.

- 2026-12-26, 743182a, beta3 to 1.17.10-beta4, Zotero 10.0.11. Item 4 PASS, table returned privately. Last run of all five fish-* scripts. Official total 691. OpenRouter had 692 entries for S3 Pro Free and 7873 for All models. The four new defaults (voices and three source switches) differ from absent beta3 values. All user flags restored and beta4 defaults confirmed.

- 2026-12-26 #412, 8bd8c22, beta2 to 1.17.10-beta3 on Zotero 10.0.11. Item 3 PASS. [Verification table](https://github.com/xujialiu/Zotero-OpenReader/issues/412#issuecomment-8087166363). Last run of close-pane, layout and paint. All nine preference snapshots matched.
- The initial OpenRouter scan used the first vertical pixel as background and reported 36.5px. Sampling the side gutter and checking the contiguous center span independently verified 23px.

- 2026-12-26 #412, be718fd, 1.17.10-beta to beta2, Zotero 10.0.11. Last run of menus, missing, commands and audit. Items 1 and 2 PASS in the same verification table.
- Keyless enabled fixtures log missing-key voice listing errors. The beta lacks openrouter.model. The beta2 default is empty, so cleanup reports false for that effective value even after clearing the override. Audit confirms no user value before or after.
