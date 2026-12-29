[Checklist index](../README.md) · [Script kit](../scripts/voice-catalog/README.md)

## The Player can use a ready voice while another Provider is loading (issue #261)

For items 7 and 8 use the separate [Retry setup](#retry-across-readers)
below. The System voice and hand-back steps apply only to items 1–6.

Run [baseline 0](../baseline.md) first and restore all state in
[cleanup](../cleanup.md). Use standalone copies of `fixture-a.pdf` and
`fixture-b.pdf`; do not play or change a user's document. With WebDAV
isolated, use System voices and a credential-free loopback Kokoro fixture
whose `/v1/audio/voices` answer can be held, released with a voice or an
empty list, or refused. Check the effective destination before Play. Use
one local fixture voice such as `af_sample`, with valid local audio. Do not
send metered synthesis, sign out, open native dialogs, or change the user's
server or account outside the isolated test configuration.

Before repointing the fixture Provider, keep it off and make sure no real
key or gateway header can reach the loopback server. Preserve any affected
original values and user flags in Zotero's live runner memory only; never
return or write credentials to disk. Restore the original address and
headers while the Provider is still off, then restore its switch. Refuse
this setup if exact restoration cannot be guaranteed.

Snapshot the affected provider switches and the fixture Provider's address,
Global default voice, favorites, favorites-only, speed, volume, native
`reader.readAloudVoices`, and any other pref readied for the run; restore
values and user flags verbatim. Snapshot the native voice choices privately
and compare without printing them. The fixtures may have test Document
voices; erase the fixture attachments and records in cleanup. Only perform
a disable/re-enable check if that operation can be confined to the test
tabs; otherwise report the live limit and rely on the native-manager test.

**Before any Play:** use IDs from the plugin's own System catalog, not
Zotero's browser voice URIs. Prove the fixture's saved Document voice
through `diagnostics.documentVoices()`; planting `readAloud.memory` does
not change it. No Play is allowed if the saved voice or a proposed
explicit pick is outside the System/loopback allowlist. Do not treat an
idle Player or an unmatched voice ID as a playback observation. A
script-started suspended audio clock does not establish a device fault;
follow the baseline's trusted-key probe before classifying audio.

Read the fixture's Player from `diagnostics.pluginPlayer()`, its list from
`diagnostics.liveVoiceList()` (reader order), and its audio and selected
voice from `diagnostics.engine()`. Use title to identify the fixtures.
`liveVoiceList.sources` being non-null and showing independent outcomes
proves this is the plugin's list rather than a finished native load.
Expected values below are derived from the implementation, not a live PASS.

### 1. A ready Provider can already read

With the Kokoro listing held, select a System voice in the Player and play
it. Before releasing Kokoro, `liveVoiceList.sources.system` is `ready` and
`.local` is `loading`. The Player offers System, `engine.controller.ours`
is true, `engine.session.voice` is the selected System ID, and audio time
advances if the audio baseline passed. Release the list: `.local` becomes
`ready`, and the existing voice, controller count, and playback continue;
there is no new start or re-read caused by the list. The same condition
with a delayed Zotero response is covered by the native-manager fixture.

### 2. One Play waits for the requested voice and place

Select the local test voice for the document, close its Player, and hold
its next listing. Make a selection and press `Shift+Space` once; there is
no active controller while `.local` is `loading`, and the Player reports
that it is waiting for Kokoro's voices. Move the selection or look at the
other fixture tab without pressing Play there. Release the listing. The
first segment is at the place selected for the original Play, in the
saved local voice, with no additional press. A trusted key is preferred
for the keyboard check; a direct start is only a mechanism check.

### 3. A late answer cannot start after Stop, close, or an expired wait

Repeat the held listing and cancel it with Stop or the Player close. After
the released answer, no controller or playing session may appear for that
request. Also let the listing fail its bound once; it must report the
Provider, preserve the Document voice, and not start on a subsequent
successful listing without a new Play. The virtual-clock test covers a
reply arriving after the Play deadline itself, independently of the I/O
bound.

### 4. Another document's Play supersedes the old one

While A waits on its voice, play B in System. Releasing A's list must not
start it or interrupt B. Then reverse the order: while B is speaking,
press Play on A with the slow list held. B is paused immediately, before
there is an A controller. Refuse A's list; A reports Kokoro could not be
reached and B is still paused. No provider is silently substituted.

### 5. A failed listing does not relax favorites

With only the local voice marked and *Offer only favorite voices* on,
System is not offered while Kokoro is loading. Refuse the listing:
`liveVoiceList.sources.local` is `failed`, the Player reports Kokoro by
name, System is still not offered, and neither the favorite nor the saved
voice was changed. In a separate discovery, return a successful empty
Kokoro list; System may now appear but must not start by itself. The
filter switch itself remains on.

### 6. The two sets of choices are separate

Restore and explicitly pick a plugin voice in a fixture. Verify the native
voice/tier preference is unchanged, and the Document voice has the chosen
ID. If safe to disable for the hand-back check, an open plugin Player
closes without starting native audio, its previous Position is retained,
and native Read Aloud no longer lists plugin voices after reopening. Do
not play a metered voice to prove native selection. The offline fixture
starts with Zotero B saved, chooses the plugin's System voice, hands the
reader back and proves Zotero still chooses B, not the first native voice.

Finish with [playback item 3.26](playback.md) and the restoration report.
No perceptual timing or paid-provider validation is claimed by this case.

### Local catalog recovery (issues #315, #371, #398)

The main session checks pending Play during favorite discovery in
`test/read-aloud/voice-catalog-flow.test.ts`. Retry refreshes the
requesting reader's list without resuming paused reading in
`test/read-aloud/live-voice-list.test.ts` and
`test/read-aloud/player-lifecycle.test.ts`. With all Providers off,
`test/read-aloud/voice-availability.test.ts` and
`test/ui/player.test.ts` check the recovery decision and the Settings
and Cancel choices using a prompt double.

### Upgrade and reader state (issues #370, #389)

The main session uses `test/core/compatible-migration.test.ts` to
verify that adding the server qualifier preserves a Document voice with
a maximum-length legacy ID. In `test/read-aloud/catalog-memory.test.ts`
the manager fixture releases the obsolete controller, becomes inactive,
and starts the migrated voice only on Play. For an installed reader kept
open across the upgrade, the distinguishing observation is its manager's
playing state: it must be idle while it has no controller.

## Retry across readers

Use [baseline 0](../baseline.md) and the session command from each
empty, offline Zotero 10 and 11 READY record. Confirm the installed XPI
and bundle hashes, clean startup, idle transports, WebDAV folder off and
volume zero. Keep accounts, personal data, native dialogs and external
services out of these checks. Before changes snapshot Provider settings,
favorites, cache, volume, default and Document voices, native voice
memory and all other touched preferences and user flags privately.

Use the [shared runner](../scripts/_shared/README.md). Adapt the guards
and silent WAV replies in the
[lifecycle kit](../scripts/plugin-lifecycle/README.md)
(`update-base.js`, `update-open.js`) and the held listing in
`probe-04-06.js` from the [catalog kit](../scripts/voice-catalog/README.md).
The original scripts use other fixtures or System voices. Use only
credential-free local doubles, block all other requests and check the
effective addresses and empty headers before enabling either Provider.

- Offer a fixed Model and speaker through OpenAI Compatible. Use its
  full server-qualified ID and `mul`. For items 7 and 8 also offer
  Kokoro `local::af_sample` in `en-US`. Keep all other Providers off.
  Disable Only favorites and audio caching. Verify each saved
  `voice.id` and `voice.lang` in `diagnostics.documentVoices()` before Play.
- Count attempts at the transport by Provider, speaker and fixture
  sentence, including Prefetch, `/dev/captioned_speech` and
  `/v1/audio/speech`. The catalog stub's `speechTotal` counts only
  the plain route. Read each reader's own `#ztts-player-frame` and
  manager. Match the parsed results of
  `diagnostics.liveVoiceList()` and `diagnostics.engine().readers` by
  reader index. Open `.status-button` to inspect `.retry` and its
  `data-operation`. Use the installed controls for each action.

### 7. Playback Retry takes over from a waiting tab (#551)

1. Use two attachments, `fixture-a.pdf` in A with Kokoro and
   `fixture-b.pdf` in B with OpenAI Compatible. Start B. Fail its first
   sentence's speech request with a network error after the Player opens.
   Let B's listings finish. Leave B active and paused with a playback
   error and Retry `playback`. Keep the failed sentence for comparison.
2. Keep the hold, Retry and release in one bounded runner step.
   Hold A's Kokoro listing on Play. Require a pending request,
   `sources.local: "loading"`, disabled Play naming Kokoro and no
   controller. Switch back to B and confirm the wait survives the tab
   change. Click B's playback Retry once. Answer the same sentence with
   a long silent WAV. Before releasing A's list, verify B resumes
   and A's `state.waitingForVoice` clears in `diagnostics.pluginPlayer()`
   while the listing is still held.
3. Release the list with A's saved voice before the listing times out.
   Require `sources.local: "ready"` and the waiting label gone. A has
   zero speech POSTs, no controller and no increase in `stats.started`.
   B alone is active and unpaused with `controller.ours: true`,
   `session.playing: true` and the original voice. Check
   `session.playbackTime` advances across release if the audio baseline
   passed. A timeout or a failed list cannot demonstrate takeover.

### 8. A second reader changes the voice after a failed Play (#561)

1. Open **one** fresh `fixture-a.pdf` in a tab and a second reader
   (`openInWindow: true`). Verify two distinct handles and the same
   attachment key. Save Kokoro before opening either Player. Refuse
   Kokoro's listing while keeping OpenAI Compatible ready in both.
   Start in the tab. Confirm `sources.local: "failed"`, an inactive
   manager and a Kokoro error with Retry `start`. Keep the tab open.
2. Opening the second Player also attempts Play. Let it fail on Kokoro,
   then choose OpenAI Compatible, Multilingual and the fixture speaker
   in that Player. Close its Player without pressing Play again.
   Both rows in `diagnostics.documentVoices().readers` must show the
   same new ID and Language in `saved.voice`, with `saved.manual: true`.
3. Leave Kokoro failed. On returning to the original tab, read its
   `.status-button` title after the next update, before calling
   `pluginPlayer()`, which recomputes the error. The old message and
   Retry `start` must be gone. If a listing-only Retry remains, its
   operation is `catalog`. Both managers stay inactive with **zero**
   speech POSTs through this point. Press Play in the original tab. Only now
   should its first POST name the new speaker and `session.voice` match
   the saved ID. The second reader stays idle.

### Local coverage and cleanup

`test/read-aloud/reading-start.test.ts` covers a pending Position,
pausing an active reader, an unfinished voice choice, stale clicks,
missing voices, timeouts and a Language change on the same ID.
`test/read-aloud/catalog-retry.test.ts` and `test/ui/player-controls.test.ts`
cover same-choice recovery and the distinction between Retry operations.

On every exit stop the fixture Players, settle held replies under
interception and close reader windows with `reader.close()`. Finish
[3.26](playback.md) and [cleanup 7](../cleanup.md). Remove fixture records
and verify Position and tombstone counts. Restore addresses while
Providers are off, hooks by identity, preferences and flags with
`readAloud.memory` last. Confirm isolation and restoration, review errors
and report any missing precondition as NOT TESTABLE. Muted playback
does not establish listening quality.
