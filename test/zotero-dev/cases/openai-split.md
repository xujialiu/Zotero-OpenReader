[Checklist index](../README.md)

## Xiaomi MiMo and OpenAI Compatible (issues #113, #115 and #306)

The [upgrade case](compatible-upgrade.md) covers retirement of the
standalone OpenAI Provider. The historical split kit tests the old
three-section pane and must not be run on this build.

1. **Retired dropdown.** With WebDAV off, preserve and set artificial
   `openai.server` and `openai.model` values alongside a distinct
   `mimo.model`. Reinstall. These three values stay unchanged. Old
   dropdown settings never become a source of credentials.
2. **Settings.** Expect OpenAI Compatible after Kokoro-FastAPI and Xiaomi
   MiMo after System voices. Compatible offers Address, API key, Model,
   Voices and Extra headers. MiMo has a fixed address with no Extra
   headers. Both have their own switch and Test connection.
3. **Connection.** With an authorized test account and server only,
   MiMo uses the chat route and Compatible the speech route. Compatible
   without an address fails without sending a request. No gateway
   header reaches MiMo. Use unit coverage for any unavailable service.
4. **Catalog.** With both enabled, inspect
   `diagnostics.providerTiers()`, the voice browser and the Player.
   Look for `mimo` and `compatible` under their distinct display names.
   Use the actual published IDs. The server identifier in a Compatible
   ID never appears in the voice label or in the speech request.
5. **Cleanup.** Restore the preferences and their user-value flags,
   close the test windows and complete the baseline cleanup.
