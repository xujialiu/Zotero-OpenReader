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
