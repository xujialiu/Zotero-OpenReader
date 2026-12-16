[Checklist index](../README.md) · [Scripts](../scripts/compatible-upgrade/README.md)

## OpenAI moves to OpenAI Compatible (issue #306)

Run [baseline 0](../baseline.md) on 1.17.7 in a fresh disposable profile
with the WebDAV folder off. No paid service, real key, document, audio
or native file dialog is needed. Preserve values and user-value flags
for the two sections, migration marker, voice preferences, synthetic
document record, sync state and any other setting touched. Use artificial
values only. Report credentials by equality or absence only.

1. **Before updating**, leave the pane closed. Set the old official
   Provider on with a synthetic key, no user Model and manual Voices
   `alloy`. Set Compatible off with a different synthetic server
   `https://example.invalid`, fake key, fake header and Voices `alloy`.
   Use the official `alloy` as Global default voice, the other as a
   Document voice (`documentVoices.user/TEST0306`, manual, time 12),
   and mark both favorites. Keep the MiMo settings and obsolete
   `openai.server` untouched. No request to either server is expected.
2. **Install the beta in place.** Check the new build and baseline.
   `diagnostics.compatibleMigration()` returns completed true and
   report with official and conflict true. Check the nonblocking
   `ztts-compatible-notice` immediately. Compatible is enabled, its
   address is `https://api.openai.com`, the key matches the official
   fixture, officialKey is true, Model is `gpt-4o-mini-tts`, Voices
   is `alloy` and headers are empty. No old official user values
   remain. The default ID starts with `compatible::@` and ends with
   `:alloy`. The document keeps `compatible::@unavailable:alloy`,
   manual intent and time. Both distinct IDs remain favorites.
3. **Reinstall the same beta.** The report is null and the saved values
   are identical. There is no new conflict notice. Check
   `diagnostics.providerTiers()` and the pane. MiMo and OpenAI
   Compatible remain separate and there is no standalone OpenAI
   entry. The browser offers `alloy` under OpenAI Compatible.
4. **Disable Compatible.** The Address alone remains locked, with a
   message to clear the key. Clear the synthetic key. Confirm that
   Address unlocks and officialKey goes false. Do not press Enable,
   Test connection or Play.
5. **Restore** the snapshot including the migration marker and
   user-value flags. Close test windows, verify WebDAV isolation,
   compare errors and run [cleanup](../cleanup.md).

The reverse conflict, incomplete writes, stale catalog requests, setup
priority, backup conversion and mixed-version WebDAV merge are covered
by automated fixtures. Live checks require no WebDAV traffic.
