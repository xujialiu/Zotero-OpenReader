[Checklist index](../README.md) · [Scripts](../scripts/system-voices/README.md)

## System voices

Items 1.8, 1.17 and 1.18 of the checklist, under their original numbers.

### 1.8

8. **System voices.** `diagnostics.systemProvider()` → `enabled`,
   `platform` (`"win"` / `"mac"`), `unsupported: null`, `backend` with
   its `platform`, `wordTimestamps` and state, voices with
   `id`/`name`/`lang`/`zoteroId`; then with the first voice id →
   `synthesis.bytes` > 0, `type` audio, `backendAfter`. **On Windows**:
   `backend.running`, ids `sapi5/…` / `onecore/…`, `zoteroId`
   `local-urn:moz-tts:sapi:<desc>?<lang>`, `synthesis.words` > 0 (or
   `words: 0` with the SAPI-rate `note`); Test connection → `Connected.
   N voices available. Word timestamps available.`; the note beside the
   `?` reads `Your Windows voices, with word highlighting.` **On macOS**
   (issue #23, 1.11.0): `backend.wordTimestamps: false` and
   `backend.spawned` counting up (one `osascript` per listing, one `say`
   per sentence); every id `osx/<identifier>` with `zoteroId`
   `local-urn:moz-tts:osx:<identifier>`, the id set identical to
   `speechSynthesis.getVoices()` in the main window (191 = 191 on
   2026-09-06); `synthesis.words: 0` with `note: "macOS voices come
   without word timings"`; `diagnostics.systemProvider('osx/com.apple.voice.nosuch')`
   → `synthesisError` naming the voice and no `synthesis` — `say` alone
   would have spoken Samantha, exit 0; Test connection → `Connected. N
   voices available. Synthesis works. No word timestamps: macOS voices
   have none, so the sentence is highlighted.`; Enable turns
   `system.enabled` on and locks the section. When checking the installed
   macOS preference update (#324), first snapshot the native voice
   preference privately. Seed a listed native ID in both `voice` and
   `tierVoices.local` for its language. Enable System, wait for the
   voice refresh to settle, then check that both entries still hold that
   ID. Disable, recheck and restore the original preference and its
   user-value flag. The earlier macOS build rewrote a planted native ID to
   `system::osx/<id>` in `voice` and `tierVoices.local` about 0.5 s after
   Enable and logged `adopted 1 remembered voice(s)`. Disable turns
   the section off. The current note
   reads `Your Mac's voices, highlighted by sentence.` with the Windows
   and Linux notes `hidden`. **On Linux** instead: `unsupported` is the
   platform sentence (`System voices are available on Windows and macOS
   only; this build has no speech helper for Linux.`), the note reads
   `Not available on Linux.`, and Test connection **and** Enable on the
   System voices section write that same sentence, word for word, to
   `#ztts-test-result-system` — never a sentence about an address, which
   that section does not have (issue #47); Enable leaves the pref false.

### 1.17

17. **One row per voice when macOS lists a voice twice** (issue #185,
    1.16.12-beta3; macOS 27.0.1, build 26A434, where the system's list has
    235 entries for 193 identifiers). With System voices enabled (on a
    profile that keeps them off, through the pane's switch, and off again
    after): `diagnostics.systemProvider()` → `platform: "mac"`, `voices`
    193 long with no repeated `id`, and the ids of Daniel, Moira, Rishi,
    Samantha and Tessa (the five English voices the system repeats) once
    each; Zotero's debug output reads `macOS lists 193 voices` for the
    listing (235 before the fix). With Offer only favorite voices off, in
    an open reader whose Player has listed its voices, the manager's `_allVoices` holds 193 ids starting
    `system::`, none twice. The voice browser's System column reads
    `(193)`. In the Player on the System entry and English (US), with the
    voice listed just before Samantha selected (Rocko on this Mac) and the
    reading paused, `Shift+.` three times → the pending switch's target
    (`diagnostics.engine()`, the reader's handoff) takes three different
    ids in the list's order, Samantha's among them, never the same id
    twice in a row (before the fix it stayed on Samantha's twin), and
    `manager.selectedVoiceID` follows it at the next Play: a pick during
    a session parks in the Handoff (`voice-pick.ts`), and an idle manager
    with the session ended is not reachable on this build (1.16.12-beta3
    run). Commit the voice selected at the start back after.

### 1.18

18. **Stopping the plugin ends the Windows speech helper for good**
    (issue #191, 1.16.12-beta3). **Windows only**; on macOS there is no
    helper and the item is NOT TESTABLE. Count `powershell.exe` with
    `tasklist /FI "IMAGENAME eq powershell.exe"` before reading. Start
    reading with a System voice (the default Prefetch asks for several
    sentences at once) and within the first second disable the plugin
    (`addon.disable()`): within 5 s the count is back to what it was
    before the reading, and stays there 30 s later. Enable the plugin
    again; reading a System voice then starts one helper
    (`diagnostics.systemProvider()` `backend.running: true`, `starts: 1`).

### 1.19

19. **Stop during macOS voice discovery (#275).** The deterministic
    process-launch timing is a backend regression test in
    `test/core/providers/system/mac.test.ts`. A pre-stop request must
    finish without launching say after the stop, and the next generation
    can discover voices. In disposable Zotero, confirm a local System
    voice can be listed and used after an in-place plugin restart.

### Local System voice checks (issues #324, #369)

The main session uses `test/ui/prefs-pane-state.test.ts` to check that
enabling and disabling System preserves the native voice IDs and speed.
In `test/core/providers/system/index.test.ts`, Stop during temporary
path allocation prevents a late Windows or macOS helper launch. Item
1.19 retains the installed macOS listing and synthesis observation.
