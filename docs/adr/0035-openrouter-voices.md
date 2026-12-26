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

Enable and Test connection validate the key and list the public catalog.
Only synthesis uses the speech route. Select a supported format for the
chosen voice, constrain routing when only some endpoints support the
combination, and keep the Model's natural speaking rate.
