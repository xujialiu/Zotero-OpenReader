# Choosing an OpenRouter voice for each document

*See the [engineering decision](../adr/0035-openrouter-voices.md).*

A paper can use Kokoro while a novel uses Grok's Eve. Enter the
OpenRouter key once in Settings. In each document, open the Player,
choose OpenRouter and a language, then choose a voice from its Model's
group. The next time you open the novel, it remembers Eve on Grok.
Choosing a voice for the paper affects only the paper.

OpenRouter gets its own switch. You can keep your OpenAI Compatible
server ready alongside it. Putting OpenRouter in that server's settings
would save one switch but make you reconfigure the server to go back.
A single Model in Settings would shorten the voice list but make the
Model a choice shared by all documents.

The key is the only text you need to enter. The first version offers
voices listed by the service and a “Default voice” choice where the
service documents one. A Model that requires you to look up and paste
a voice ID falls outside this selection.

Model groups start collapsed. Search by Model or voice name to see
matching voices. The price link beside each Model opens its official
page. Checking the key and loading these choices generates no speech.
A preview or reading can incur the chosen Model's charges. Adjust speed
in the Player. The plugin selects the audio format and uses the Model's
normal delivery.

## Limiting OpenRouter to one Model

Settled for [issue #412](https://github.com/xujialiu/Zotero-OpenReader/issues/412).
The Model menu in Settings fetches the current choices when the pane
opens. **All models** keeps the per-document choices described above.
Choosing one Model offers only its voices. A paper that remembers a
different Model waits for a new voice pick before reading and keeps
its saved choice in the meantime.

Free Models appear first. Known free and paid Models carry a localized
suffix. A Model with unknown pricing shows its name alone. OpenRouter's
explicit free variants keep their free label when prices cannot load. The Model menu stays editable after Enable.

Enable and Test connection only check the key. If OpenRouter verifies
it while the Model list is unavailable, you can still enable the service.
Your Model choice stays in place and you can retry the list separately.

## Fish Audio voice sources

With a specific Fish Audio Model selected, **Voice sources** has two
switches. **Official voices** is on by default. Turn on **Manual voices**
to paste a public voice ID or voice-page link. Turning both off leaves
the list empty.

[Issue #532](https://github.com/xujialiu/Zotero-OpenReader/issues/532)
removes two choices from this view. **Your voices** required a second
key and could list private voices that OpenRouter could not use.
**Default voice** remained available even with every source off. A
document that remembers an unavailable voice waits for a new pick.
Switching to **All models** restores its usual choices, including any
personal library enabled in an earlier version. The separate Fish Audio
Provider keeps all three switches.

One selected Model needs only the speaker name in the voice column. All
models keeps the Model names so readers can distinguish matching voices.
