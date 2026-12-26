[Checklist index](../README.md) · [Scripts](../scripts/fish-model/README.md)

## 1c. Fish Audio: the model (issue #182)

Touches `zotero-tts.fish.*` (`enabled`, `model`, the retired `freeOnly`),
the settings window, a backup file in the scratch directory and one
fixture tab. Run with the owner's key, whose account has API credit 0
(2026-10-16): the free model answers, a paid one answers 402, so nothing
here can spend. Fish answers a model it does not know as the paid
`s2.1-pro`, and the plugin no longer checks for it (#181's check was
withdrawn on 2026-10-16): never send one from an account with API
credit. The key is never printed.
Save every pref named above first and restore it at the end.

### 1c.1

1. **The entries.** Fish Audio off. Open the settings window: the Model
   dropdown `menulist#ztts-fish-model` lists, once Fish's own list has
   arrived (a keyless `GET https://api.fish.audio/compat/v1/models`, about
   a second), `s2.1-pro-free (free)`, `s2.1-pro (paid)`, `drama-3 (paid)`, `s2-pro (paid)`, then `s1 (paid)` while Fish still lists it —
   free or paid, never a price (the owner, 2026-10-16: the user looks the
   price up); in a zh-CN Zotero, `s2.1-pro-free (免费)`,
   `s2.1-pro (付费)` and so on. The
   selected entry is `fish.model`. A pick writes the pref. Enable keeps the Model menu editable
   while locking credentials. See the [Model menus case](provider-models.md)
   for the current checks.

   For issue #230, verify the Model and source controls through the real
   settings pane, together with [voice sources item 10](fish-voice-sources.md).
   An external Model/source pref write must repaint the selected Model and
   Manual voices restriction without running another connection check.
   Account refresh keeps those choices and restrictions. No synthesis is
   needed: keep Fish off with an empty key for connection checks, and
   restore its original settings privately at the end.

   Unit-only: a Model list arriving during a held check adds entries without
   changing the stored choice or unlocking fields; the same list and check
   arriving after the group is disposed must change nothing. Covered through
   the pane's Provider settings module in `test/ui/fish-provider-state.test.ts`,
   including a stored Model neither list offers. Do not manufacture network
   stalls against Fish to repeat these deterministic interleavings live.

### 1c.2

2. **The upgrade.** With the previous release installed, set
   `extensions.zotero.zotero-tts.fish.freeOnly` to `false` and clear
   `fish.model`; install the build. `fish.model` reads `s2.1-pro`,
   `Zotero.Prefs.prefHasUserValue('zotero-tts.fish.freeOnly')` is false
   (the relative name alone: with `true` Zotero takes the name as the full
   one, and the answer is always false), and the debug store holds `[zotero-tts] Fish Audio reads with
   s2.1-pro: the free-model switch was off`. Repeat with `freeOnly`
   cleared (On, the default): `fish.model` stays unset and the dropdown
   shows `s2.1-pro-free (free)`.

### 1c.3

3. **A chosen model neither list offers.** Fish Audio off; set
   `fish.model` to `s9-not-a-model` by pref. The dropdown's last entry
   reads `s9-not-a-model`, with no price, and is selected. Put back
   `s2.1-pro-free`. (Until 2026-10-16 this item checked #181's refusal of
   such a model before any request; that check was withdrawn. Test connection now checks only the key. A preview can still incur
   paid fallback charges.)

### 1c.4

4. **A change of model is heard.** Reading on the free model, a sentence
   read twice the second time logs `(cached)`. Set `fish.model` to
   `s2.1-pro` by pref and replay it: no `(cached)`, and the reply is the
   402 of item 1a.4 — the old model's audio is not served for the new one.

### 1c.5

5. **An old backup.** Restore a backup file whose settings hold
   `"fish.freeOnly": false` and no `fish.model`: the restore reports no
   ignored key for it, and `fish.model` reads `s2.1-pro`.

### 1c.6

6. **Restore** every saved pref, close the fixture tab and the settings
   window; `diagnostics.l10n()` → `blank: []`, no plugin error in the
   error console.
