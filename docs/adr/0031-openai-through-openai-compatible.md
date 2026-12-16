---
status: accepted
date: 2026-12-16
issue: 306
---

# Use OpenAI through OpenAI Compatible

*The product argument is [design 0031](../design/0031-openai-through-openai-compatible.md).*

[OpenReader #588](https://github.com/xujialiu/OpenReader/issues/588)
retired the app's standalone OpenAI Provider. In Zotero-OpenReader,
[issue #113](https://github.com/xujialiu/Zotero-OpenReader/issues/113)
separated the official service from a configurable server so both could
be enabled independently. Consolidating them gives up that concurrency.

## Provider boundary

Retire the standalone Provider and use OpenAI Compatible for the
official speech service. Both adapters already use the same speech
route and fallback voices (`src/core/providers/openai.ts` and
`src/core/providers/compatible.ts`). The official adapter fixes the
address and requires a key. OpenAI Compatible accepts a server address,
an optional key and gateway headers. Xiaomi MiMo uses a separate chat
route and remains independent.

## Selection on upgrade

Settled on 2026-12-16. Select the first applicable configuration.

1. Enabled `compatible`
2. Enabled `openai-official`
3. Configured but disabled `compatible`
4. Configured but disabled `openai-official`

Keep the selected configuration's enabled state. Giving a disabled
Compatible setup priority over an enabled official one would interrupt
reading for someone who had merely tried a different server. When the
states match, preserve the existing Compatible setup intact.

For the disabled cases, a nonblank `compatible.baseURL` or
`openai-official.apiKey` qualifies the corresponding setup. Neither
the official Model default nor a registered default preference proves
that someone configured a Provider. A fresh install stays unconfigured
and disabled. Only `openai-official.*` identifies the separate official
setup. The earlier `openai.*` keys could belong to several services.
Their conversion was retired in
[issue #115](https://github.com/xujialiu/Zotero-OpenReader/issues/115).

If the official setup wins, use `https://api.openai.com`, copy its API
key, Model and Voices, and clear the displaced `compatible.headers`.
The old official default Model is `gpt-4o-mini-tts`, whereas Compatible
defaults to an empty Model. Resolve the source values before moving them
so a user who relied on the default keeps the same Model. Keep the
existing speech route. There is no automatic Model change or Realtime
integration. The [Provider admission rule](../PHILOSOPHY.md#rules)
requires faithful reading. A prompt asking a conversational Model to
narrate cannot ensure that it will read a question verbatim. OpenReader
#588 reports both successful prompted samples and an answer that
elaborated on the input.

Show one nonblocking notice only when the migration displaces a
configured setup. Identify the retained service and explain that some
documents may need a new voice. A routine upgrade or recovery of an
already reported conflict must not repeat the notice.

## Preserve the source of each saved voice

A saved voice includes the Provider and voice ID but omits the server
address (`src/read-aloud/voice-catalog.ts`, `encodeVoiceId`). A blind
prefix change can redirect a document to another service. So can
leaving an existing Compatible voice untouched when its server is
replaced.

Migrate the winning setup's Global default voice, Document voices and
favorites to the retained Provider. Preserve language, manual versus
inherited intent and the original time of each document choice during
upgrade. A migration is not a new manual pick. Retain the losing setup's
choices as unavailable, including when both lists contain `alloy`.
They cannot select, favorite or request a namesake from the winner.
Only an explicit voice pick can replace an unavailable choice, following
[ADR 0009](0009-each-document-keeps-its-voice.md),
[ADR 0020](0020-an-entry-or-language-pick-selects-no-voice.md) and
[ADR 0026](0026-the-plugin-owns-its-voice-catalog.md).

Apply the same protection to later changes of server, including an
address change arriving through settings sync. A saved choice for a
different server stays unavailable until a new pick. Changing only
the Model or rotating the key on the same server leaves voice choices
intact. The address spellings with and without the optional `/v1`
suffix resolve to the same speech endpoint.

## Credentials and recovery

Keep a transferred official key bound to the official service. Changing
servers requires clearing that key first. This protection must survive
a restart, a backup round trip and settings sync. The migration itself
requests no synthesis. The same recipient and voice require no new
consent prompt in Zotero-OpenReader.

Do not expose a partial setup to requests or sync. An interrupted
transfer must be recoverable. Verify the destination before clearing
the retired preferences and displaced credentials. Do not keep a
second plaintext recovery copy. Repeating the upgrade must leave the
completed setup intact, including after an in-place plugin reload
with old defaults still registered (issue #113).

## Backups and settings sync

Apply the same selection and voice rules to settings backups from the
two-Provider period before filtering unknown keys. An explicit restore
retains its normal precedence over earlier synced choices.

WebDAV currently merges individual settings by recency
(`src/core/settings-sync.ts`). During migration, the address, API key
and Extra headers must come from the same setup. A restore or sync can
check an enabled Provider by synthesizing a sample
(`src/ui/prefs-pane.ts`, `testConnection`). Protect credentials before
any such check. Retain the existing exclusion of local and LAN server
settings from sync in both directions.

Isolate these Providers and their associated voice choices and favorites
between pre-migration and post-migration clients. An older client can
interpret a migrated `compatible::alloy` as its own server's voice.
It can also merge an address independently of the corresponding key.
Do not publish a migrated choice or credential in a form that lets an
older client use it with the wrong server. Unrelated settings and
Positions continue to sync across versions. Upgraded clients resume
sharing the affected settings with one another.

Keep the ordinary connection checks after restore and sync. The
existing `checkSynthesis` probe sends `Hi` and may be billed. It runs
only under the existing check rules, with a complete setup. The local
upgrade introduces no extra probe.

## Implementation

The Compatible catalog qualifies each voice ID with the first 96 bits
of SHA-256 over the normalized server address. Only the original voice
name goes to the server. The adapter checks the prefix for samples,
connection probes and reading. A displaced choice has an unavailable
prefix that no server can publish. The marker for a pending upgrade
holds the selected source, conflict flag, original sync time and cleanup
phase. It contains no credentials.

The shared file carries the full configuration in
`compatible.accountWithApiKey`. The name lets older diagnostics mask its
value. Affected voice records use a `scopedVoices.` prefix. Old settings
in that file pass through for older computers, which cannot interpret
the new keys. Existing backup files remain unchanged until replaced.
