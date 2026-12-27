---
status: accepted
date: 2026-12-26
issue: 411
---

# Give OpenRouter its own Provider and scope voices to their Model

*See the [product decision](../design/0035-openrouter-voices.md).*

OpenRouter accepts OpenAI-compatible speech requests, but a preset
would occupy the single server slot reserved by
[ADR 0031](0031-openai-through-openai-compatible.md). Its Model setting
applies to all voices on that server. Readers want to use both services
concurrently and choose an OpenRouter Model independently in each document.

Use a dedicated OpenRouter Provider with a fixed service address. Its
catalog identity for a voice includes the exact Model ID and either the
published voice ID or the Model's documented default. The default must
be distinguishable from a published voice literally named `default`.
Two Models publishing the same voice ID yield two choices. The Model
therefore travels with the Document voice, Global default voice and
favorite through existing catalog identity and persistence rules.
The Player groups voice choices by Model. Choosing a group alone does
not select a voice. See [ADR 0009](0009-each-document-keeps-its-voice.md)
and [ADR 0020](0020-an-entry-or-language-pick-selects-no-voice.md).

The public speech catalog supplies Model IDs and advertised voice IDs.
An unlisted voice inventory does not establish that a Model accepts an
omitted voice. Offer a default only where the service documents that
behavior. The first version admits combinations a reader can select
without supplying any text beyond the API key. Discovery is for speech
Models that can read the supplied text under the project's
[Provider admission rule](../PHILOSOPHY.md#rules).
See the [OpenRouter speech guide](https://openrouter.ai/docs/guides/overview/multimodal/tts).

The original Enable and Test connection checks validated the key and
listed the public catalog together.
Only synthesis uses the speech route. Select a supported format for the
chosen voice, constrain routing when only some endpoints support the
combination, and keep the Model's natural speaking rate.

## Settings filter (2026-12-26)

[Issue #412](https://github.com/xujialiu/Zotero-OpenReader/issues/412)
adds an optional Model filter over the eligible public speech catalog.
All models is the default. A specific Model limits availability for
selection and synthesis. The scoped Model and voice ID remains the
identity for favorites, the Global default voice and Document voices.
A filter change cannot migrate those records or authorize a fallback.
Retrieve pricing for the exact Model variant. When no usable price is
available, OpenRouter's documented `:free` ID suffix identifies a free
variant. Other unpriced Models display their name alone. The pricing
fallback changes only the label and ordering (#413).
See [OpenRouter's free variants](https://openrouter.ai/collections/free-models).

For Fish Audio, Xiaomi MiMo and OpenRouter, enabling a Provider with
automatic discovery of usable speech Models validates the account key
without generating speech. The Model remains editable while enabled.

The explicit Test connection action follows the same rule as Enable.
OpenRouter and Fish Audio can verify a key even when separate catalog
discovery fails. Show the failure with a retry action beside the Model
menu and retain the selected ID. MiMo uses its authenticated Model list
for both operations. A timeout leaves a pending Enable uncommitted.

## Fish reference voices (2026-12-26)

Fish Audio's public metadata can supplement the OpenRouter catalog.
Keep the same Model-scoped identity for a reference voice, including the
exact free or paid variant. The public library uses anonymous Fish Audio
requests. An independently selected personal source uses the Fish Audio
key only on Fish Audio. Synthesis sends the selected ID in the OpenRouter
speech request and uses a route that supports the Fish adapter and
format. Failure to resolve or use that voice cannot select a replacement.

## Sources for a specific Fish Audio Model (2026-12-28)

[Issue #532](https://github.com/xujialiu/Zotero-OpenReader/issues/532)
limits a specific Fish Audio Model to anonymous official and manual
references. The OpenRouter catalog's default entry still identifies
the endpoints and formats that accept Fish reference IDs. Keep that
route internally. Neither the default nor a published speaker ID alone
authorizes listing or synthesis in this view. Resolve the requested ID
against the enabled sources even after a successful All models listing.

All models retains its default and published speakers and honors a
saved personal source. Only that view can use a Fish Audio key for
OpenRouter or need the corresponding Reading guard. Preserve the old
preference and saved voice IDs so changing views remains reversible.
