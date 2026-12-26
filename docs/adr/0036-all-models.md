---
status: accepted
date: 2026-12-26
---

# Use Model-scoped voice IDs in All models

*See the [product decision](../design/0036-all-models.md).*

Fish Audio and MiMo use a shared speaker library, as does the configured
OpenAI Compatible speech adapter. In All models, expand the discovered
speech Models against that library. A catalog row binds an exact Model
ID to a raw voice ID for synthesis. The Compatible server prefix from
[ADR 0031](0031-openai-through-openai-compatible.md) remains outermost.
When discovery fails or a selected pair disappears, a new pick is
required before the plugin can use another pair. A Compatible connection
check in All models must never choose a Model to generate a paid sample.

For OpenAI Compatible, resolve a blank or whitespace-only Model to All
models for discovery, connection checks, synthesis and audio cache keys.
Existing empty preferences and backups use this behavior on read.

Concrete configurations retain their existing IDs and defaults. Importing
an old, unscoped speaker into an aggregate catalog would require guessing
which Model the document used. Preserve the original choice for when
its configuration is restored. OpenRouter already carries the exact
Model in both views under [ADR 0035](0035-openrouter-voices.md).

Use current published billing metadata when available. Sort confirmed
zero-cost Models first, then compare names within each group. Missing or
ambiguous pricing belongs with the remaining Models and receives no
cost suffix. A documented free variant ID is also a source of confirmed
free status for OpenRouter.
