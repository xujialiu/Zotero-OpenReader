| Script | Check | Expected observation | Parameters |
| --- | --- | --- | --- |
| startup.js | After each plugin list | Matching version, 32 true, failed empty | root |
| baseline.js | Save prefs and debug state before upgrade | Only System enabled, no keys, WebDAV off, volume 0, no readers or Settings | root |
| isolation.js | After install and startup | folder false, volume 0, state 2 | root |
| menus.js | Navigate newly opened Settings | Three XUL menus, MiMo hint, Fish cost suffixes, All models then free before paid | root |
| missing.js | Click MiMo Enable | Missing key message, enabled false | root |
| commands.js | Enable via prefs and fire menuitem commands | Exact free ID then empty with All models text, changed Fish ID, both keys disabled | root |
| cleanup.js | Close Settings and compare values and user flags | Restored flags and values except new default below, idle transport, original bounds and tab | root |
| audit.js | Compare new default and count fixture errors | Empty OpenRouter filter without user override | root |

Before starting

- Use the [case](../../cases/provider-models.md) and [runner](../_shared/README.md) one() through the READY helper only. Ping and list first. Use a fresh isolated disposable beta profile as above. Stop on unexpected baseline.
- Install beta2 after baseline, list and repeat startup immediately. Open preferences after isolation. Public catalog only. No documents, keys or playback.
- Keep runner state until cleanup and audit. Read errors and reset the runner. Compare the full menus result on disk if truncated.

Limits and run

- 2026-12-26 #412, be718fd, 1.17.10-beta to beta2, Zotero 10.0.11. All scripts last executed this run. Items 1 and 2 PASS. Table returned privately, no issue post.
- Keyless enabled fixtures log missing-key voice listing errors. The beta lacks openrouter.model. The beta2 default is empty, so cleanup reports false for that effective value even after clearing the override. Audit confirms no user value before or after.
