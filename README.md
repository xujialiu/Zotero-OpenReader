<p align="center"><img src="assets/icon.png" width="80" alt="Zotero-OpenReader icon"></p>
<h1 align="center">Zotero-OpenReader</h1>

<p align="center"><em>Text-to-speech for Zotero 10 and 11 with more voices, custom word and sentence highlighting, and keyboard shortcuts.</em></p>

<p align="center">
  <a href="https://www.zotero.org"><img src="https://img.shields.io/badge/Zotero-10%2C%2011-green?style=flat-square&logo=zotero&logoColor=CC2936" alt="Zotero 10, 11"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases/latest"><img src="https://img.shields.io/github/v/release/xujialiu/Zotero-OpenReader?style=flat-square&label=Release" alt="Latest release"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases"><img src="https://img.shields.io/github/downloads/xujialiu/Zotero-OpenReader/total?style=flat-square&label=Downloads" alt="Downloads"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/commits/main"><img src="https://img.shields.io/github/last-commit/xujialiu/Zotero-OpenReader?style=flat-square&label=Last%20commit" alt="Last commit"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square" alt="License"></a>
</p>

<p align="center"><b>English</b> · <a href="README.zh.md">简体中文</a></p>

<p align="center"><img src="assets/word-highlight.gif" width="720" alt="Read Aloud reading a paragraph: the word being read in blue, its sentence in yellow"></p>

<p align="center">If you like Zotero-OpenReader, give it a ⭐ on <a href="https://github.com/xujialiu/Zotero-OpenReader">GitHub</a> — it helps others find it.</p>

## What it adds

Zotero-OpenReader adds voices and a player to Zotero 10 and 11. The first
dropdown lists each provider, including Zotero Standard and Premium. You
can turn each one on or off separately. The plugin is built for the way
its author reads —
[why, and where it is going](docs/PHILOSOPHY.md).

- 🗣️ **More voices in the Read Aloud player**, one entry per provider — Fish Audio (free, and the one to start with), Azure Speech, Cloudflare Workers AI, OpenRouter, Speechify, a [Kokoro-FastAPI](https://github.com/remsky/Kokoro-FastAPI) or a [Fish Speech](https://github.com/fishaudio/fish-speech) server on your machine, Xiaomi MiMo or a server you choose through OpenAI Compatible — with Zotero's own Standard and Premium beside them, each behind a switch. [→ Providers](#providers)
- 🎛️ **A player in three layouts** — a bottom bar, a top bar below the toolbar, or a floating panel. Change layout without interrupting playback. [→ Player](#player)
- 🔖 **Resume where you stopped** — close a document, open it again later, press `Shift+Space`, and Read Aloud starts at the sentence you left off on. [→ Resume where you stopped](#resume-where-you-stopped)
- 📄 **The whole sentence on screen** — while a PDF is read, a sentence that runs past the bottom of the window, onto the next page or into the next column is scrolled into view instead of left cut, and `Shift+Enter` brings it back the same way. [→ Reading](#reading)
- 📃 **No line lost at a page turn** — when a sentence runs onto the next page and Zotero would skip that page's first line, the line is read and highlighted like any other. [→ Reading](#reading)
- 🧵 **No sentence cut in two** — when Zotero breaks a paragraph in the middle of a sentence, the halves are read and highlighted as one sentence. [→ Reading](#reading)
- 🎧 **A voice browser** in the settings: every voice by provider and language, a play button for a short sample, hearts for favorites, and a switch to offer only the favorites. [→ Voice browser](#voice-browser)
- ✨ **Word *and* sentence highlighting**, each behind a switch of its own, in your own colors and opacities — for Zotero's voices too. [→ Highlight](#highlight)
- ⌨️ **Keyboard shortcuts** for speed, volume, skipping by sentence or paragraph, reading from the selection, the player's options panel, auto-scroll mode, the word highlight on or off, highlighting or underlining the sentence being read, and stopping Read Aloud in every tab at once. All rebindable. [→ Shortcuts](#keyboard-shortcuts)
- 🔤 **Replacements** — have the voice say an abbreviation in full or a name the way it sounds, in every document or in one; exact words or regular expressions, while the highlight stays on the text. [→ Tutorial](tutorials/replacements.md)
- 📌 **One voice and speed everywhere** — every document and every open tab, instead of Zotero's choice per language. [→ Reading](#reading)
- ⏱️ **The pauses are yours** — how long every voice waits between sentences and before a paragraph, shorter as you read faster. [→ Reading](#reading)
- 💾 **Backup and sync** — settings and reading positions as files, or through your own WebDAV folder, so your settings and bookmarks follow you between computers. [→ Backup and sync](#backup-and-sync)
- 🔄 **Sync with [OpenReader](https://github.com/xujialiu/OpenReader)** — your reading position moves between Zotero on your computer and the OpenReader app on your iPhone, through your own WebDAV folder. [→ Backup and sync](#backup-and-sync)
- 🖥️ **Windows and macOS voices, spoken by the plugin** — the ones Read Aloud already lists, but with samples, favorites, the cache and, on Windows, word-by-word highlighting. [→ Providers](#providers)

## Install

1. Download the `.xpi` file from the [latest release](https://github.com/xujialiu/Zotero-OpenReader/releases/latest) — in Firefox, right-click → *Save Link As…*
2. **Tools → Plugins → ⚙ → Install Plugin From File…**, then restart Zotero. Inside Zotero the plugin is named **OpenReader**.
3. In **Edit → Settings → OpenReader**, enable a provider. We recommend
   starting with **Fish Audio** and its **s2.1-pro-free** model
   ([why](#providers)). In the player, select the provider in the first
   dropdown, then choose a voice.

> **Update reminder:** The plugin may not work correctly after an update.
> We recommend restarting Zotero after every plugin update.

**Upgrading an older installation to 1.17.3 or later**

- **1.9.x or earlier.** To keep reading positions, install
  [1.17.2](https://github.com/xujialiu/Zotero-OpenReader/releases/tag/v1.17.2)
  and start Zotero once before updating.
- **1.12.11 or earlier.** The same intermediate upgrade carries your OpenAI,
  Xiaomi MiMo and OpenAI Compatible settings forward. If you rely on an old
  settings backup, restore it in 1.17.2 and make a fresh backup there.
- **Previously using OpenAI?** Its separate settings move to **OpenAI
  Compatible**, which holds one server. If you configured both, save a
  settings backup before upgrading. The enabled setup wins. If both are
  on or both are off, the existing OpenAI Compatible setup wins. The
  other setup is removed. [What happens to voices](#compatible-servers)

<p align="center"><img src="assets/player.png" width="720" alt="The player as a top bar, reading with a Fish Audio voice: the word being read in blue, its sentence in yellow"></p>

## Providers

**Start with Fish Audio.** Set **Model** to **s2.1-pro-free**.
The **s3-pro-free** model can take much longer to generate speech.

- **Free.** While the offer lasts, you can read as much as you like
  without keeping a balance on your account.
- **A key without a credit card.** Sign up at
  [fish.audio](https://fish.audio), create the key, paste it in — no card,
  no billing details.
- **83 languages**, with word-by-word highlighting.
- **The best-sounding voices here** — Fish Audio's own, the ones its users
  published, and any you clone from a recording of your own.

[→ Setting it up](tutorials/fish-audio.md)

| Provider | What you need | Cost | Highlighting |
|---|---|---|---|
| **Azure Speech** | Speech resource key + region · [tutorial](tutorials/azure-speech-free-tier.md) | Free tier: 500,000 characters a month | word; sentence for the voices named *MAI-Voice-2* |
| **Cloudflare Workers AI** | Account ID + API token · [tutorial](tutorials/cloudflare-workers-ai.md) | 10,000 free Neurons a day: a few pages with an Aura voice, hours with MeloTTS | sentence |
| **Speechify** | An API key from platform.speechify.ai · 36 languages, no Mandarin | Free: 50,000 characters a month, about fifteen pages; then $10 a month for a million | word |
| **Fish Audio** | An API key from fish.audio · a choice of model · official voices, your own clones, and Model IDs, with a switch for each source · [tutorial](tutorials/fish-audio.md) | Free with its free model: no cap, no guarantee, until the date Fish Audio announced; the paid models at [Fish Audio's prices](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits) | word |
| **Kokoro-FastAPI** | A server on your machine or LAN · [tutorial](tutorials/kokoro-fastapi.md) | Free; CPU works, a GPU is faster | word |
| **Fish Speech** | A [fish-speech](https://github.com/fishaudio/fish-speech) server on a 24 GB GPU, with voices cloned from your own recordings · [tutorial](tutorials/fish-speech-server.md) | Free | sentence |
| **Xiaomi MiMo** | An API key from platform.xiaomimimo.com | Free for a limited time | sentence |
| **OpenRouter** | One [OpenRouter API key](https://openrouter.ai/settings/keys) | Each Model has its own price | word when the Model supplies word timings, otherwise sentence |
| **OpenAI Compatible** | The address of any server that speaks OpenAI's API, and a key if it wants one: a self-hosted [Chatterbox](tutorials/chatterbox-tts-server.md), a hosted service, a proxy of OpenAI | The server's own price; self-hosted servers are free | sentence |
| **System voices** | Nothing for standard Windows/macOS voices; Narrator Natural voices need a bridge | Free/offline for built-in voices | word on Windows, sentence on macOS |
| **Zotero Standard / Premium** | A Zotero account signed in under Edit → Settings → Account; a switch each in the **Zotero Read Aloud** section, both on to begin with | Zotero's own credits, bought on zotero.org | word |

The player's first dropdown lists every enabled provider that has voices
right now, and Zotero's own **Zotero Standard** and **Zotero Premium**
while their switches are on, sorted by name.

- **The entries** are Azure, Cloudflare, Fish Audio, Fish Speech, Kokoro,
  OpenAI Compatible, OpenRouter, Speechify, System, Xiaomi MiMo, Zotero
  Premium and Zotero Standard; the voices under them carry their own
  names.
- **Ready voices do not wait for another provider.** You can choose and
  use a System voice while an online provider is still loading. New
  voices arriving do not change your choice or interrupt reading.
- **A provider with nothing to offer** — switched off, its server down,
  no favorite of its own while only favorites are offered — is not
  listed until it has voices again.
- **Without a Zotero account** every other provider still works; only
  Zotero Standard and Zotero Premium are left out, as in Zotero itself.
- **One Play press while your chosen voice loads** starts reading from
  the requested place when that voice becomes available. A timeout, Stop,
  or closing the player cancels it. Looking at another tab does not cancel
  the wait; pressing Play in another document cancels it and pauses the
  old reading immediately, even if the new one cannot start.
- **Choices in OpenReader and Zotero's own Read Aloud are separate.** When
  you disable OpenReader, reopen Zotero's player to use its own choice.
  Your saved document voices, default voice, and favorites stay in OpenReader.
- **Zotero's own first-run window and its *Manage voices* window** keep
  filing every plugin voice under Local.
- **Enable**, at the end of every provider section, runs the connection
  check first: a provider that does not answer never switches on.
- **While a connection check runs**, that provider's fields are locked;
  other sections remain usable. If its settings change through a restore
  or sync before the check finishes, check again: the old result cannot
  approve the changed settings.
- **Zotero's own Standard and Premium** have a switch each in the
  **Zotero Read Aloud** section, both on to begin with. Switch one off and
  that tier leaves the player's first dropdown, the voice browser and the
  language list; nothing Zotero remembers is lost, and switching it back on
  brings its last voice back. They need a Zotero account: signed out, their
  Enable is greyed, with the reason and a **Log in** link beside it;
  signed in, Enable checks that Zotero lists voices in that tier, and Test
  connection reports the voices.
- **Remaining time**: under each tier's name, how long your Zotero
  account's credits for it will read, as zotero.org counts it. Premium
  voices cost 10 or 30 credits a minute, so Premium shows a range:
  *Remaining time: 9min – 26min, depending on voice*. *0min* is red. An
  **Add more time** link to zotero.org appears once the dearest voice has
  under 3 minutes.
- **Enable** keeps a tier off while its time is 0: add more time first.
- **Test connection** probes without switching anything on.
- **Model lists** start with **All models**, then confirmed free Models,
  then paid and unpriced Models. Each group is alphabetical. A Model
  with unknown pricing shows its name alone. In All
  models, choose **Model · voice** to use that pair for the document.
  With a specific Model selected, the voice column shows the speaker name.
- **Fish Audio, Xiaomi MiMo and OpenRouter** let you change Model while
  enabled. Enable and Test connection verify the key without generating
  speech. Disable the Provider to edit its credentials.
- **Keys, gateway headers and the WebDAV password** are covered by dots.
  The eye beside a field uncovers it, so the value can be read, selected
  and copied; a provider that is on keeps its own covered.
- **Where they are kept**: like every plugin setting, in Zotero's
  preferences in plain text, and in the settings backup file.

<details>
<summary><b>OpenRouter</b></summary>

Enter your API key in **Settings → OpenReader → OpenRouter** and click
**Enable**. The Model menu loads the public speech catalog and lists free
choices first. Free variants keep their **(free)** label even if the
price list is unavailable. Use **Retry** if the Model list
fails to load. A verified key can still enable OpenRouter. Previewing a
voice or reading text can incur the selected Model's charges.

Choose **All models** to use different Models across documents, or choose
one Model to limit the voices offered. A document that used another
Model keeps its saved choice and waits for you to pick an available voice.
In the Player, choose **OpenRouter**, a language, and then a voice.
Under **All models**, expand a Model or search by Model or voice name.
**Pricing** opens the
Model's page. Each document remembers its Model and voice. Playback speed
uses the Player's speed control.

With one Model selected, the voice column shows only the voice name.
**All models** also shows which Model speaks each voice.

With **Word** on, OpenReader highlights each word as you hear it when
the selected voice provides word timings. **Fish Audio: S3 Pro (free)**
can highlight English by word and Chinese by character. If a sentence
comes back without usable timings, the whole sentence stays highlighted.

Select a specific Fish Audio Model to see **Voices (Model IDs)** and
**Voice sources** below the Model menu. You need only your OpenRouter
key. **Official voices** is on by default. Turn on **Manual voices** to
paste public Fish Audio voice IDs or voice-page links, separated by
spaces or commas.

Turn both sources off and the list is empty. This view omits
**Your voices** and **Default voice**. If a document's saved voice is
unavailable, it keeps that choice and waits for you to pick a voice. A
non-Fish Model or **All models** hides these rows and keeps your entries.
In **All models**, earlier personal library settings still apply.

</details>

<a id="compatible-servers"></a>
<details>
<summary><b>OpenAI Compatible and Xiaomi MiMo</b></summary>

- **OpenAI Compatible** accepts one server, such as a self-hosted
  [Chatterbox](tutorials/chatterbox-tts-server.md), a hosted service or
  a proxy. Enter its **Address** with or without `/v1`, the **API key**
  if required and the **Model** the server expects. **Test connection**
  lists the Models the server publishes and tries a short sample that
  may be billed. Leaving **Model** blank selects **All models**. In this
  mode it lists the available speech choices
  without generating a sample. If the server does not identify its
  speech Models, enter the specific Model you use.
- **OpenAI's own service** uses `https://api.openai.com`. The upgrade
  keeps your Model if this setup wins. If that Model stops working,
  choose a supported speech Model yourself. Clear a transferred OpenAI
  key before changing servers.
- **Changing servers** leaves the previous server's voices unavailable,
  even when names match. Choose a new voice for affected documents.
  The retained setup keeps its default, document choices and favorites.
  Changing just the Model or key on the same server keeps them too.
- **Restoring a backup** with both setups uses the same priority as
  upgrading. Update all computers to sync the affected settings and
  voices again. Local servers stay on each computer.
- **Xiaomi MiMo** lists Models for preset voices after you enter the API
  key. Select one from the Model menu. If MiMo times out while checking
  the key, retry the check before enabling.
- **Voices** in either section accepts a comma-separated list of voice
  IDs. Leave it empty for the server's voices. Both sections highlight
  by sentence. For word highlighting with Kokoro, use **Kokoro-FastAPI**.

</details>

<details>
<summary><b>Cloudflare Tunnel and other gateways</b></summary>

Put the gateway's headers in **Extra headers** — of the OpenAI Compatible
section, or of the **Kokoro-FastAPI** one — as `Name: value` pairs separated by `;`,
for example `CF-Access-Client-Id: …; CF-Access-Client-Secret: …`.
They go out with every request. [Tutorial](tutorials/remote-access-cloudflare.md).

</details>

<details>
<summary><b>System voices</b></summary>

Read Aloud already lists the voices Windows and macOS install, under
**Local**, but bare: no sample, no favorite, no cache, no word highlight.

**Enable** in the *System voices* section gives them all of that:

- They come back under a **System** entry of the player's first dropdown —
  `Microsoft David`, `Samantha` and so on — the same voices, now with the
  voice browser, samples, favorites and the cache behind them.
- Word-by-word highlighting on Windows. On macOS the highlight stays on the
  sentence, and every sentence takes about half a second to start.
- Zotero's own copies leave the player, so nothing is listed twice, and a
  voice you had already picked keeps playing.
- At speed these voices sound a little different from before.
- On Windows you may see one `powershell.exe` while Zotero is open; Linux
  is not supported.
- **New Windows voices:** after installing voices or changing a bridge,
  click **Test connection** (or enable System voices) to refresh the voice
  browser and open Players without restarting Zotero. Pending synthesis
  finishes before the refresh.
- **Narrator Natural / Natural HD:** installing the voice alone is not
  enough; a separately installed SAPI5 bridge such as
  [NaturalVoiceSAPIAdapter](https://github.com/gexgd0419/NaturalVoiceSAPIAdapter)
  is required. That bridge's HD support is incomplete, and its Online
  voices still need Internet access.

</details>

## Resume where you stopped

Close a document in the middle of listening, quit Zotero, come back days
later, press `Shift+Space` — Read Aloud goes on from the sentence you
stopped at. Zotero on its own does not keep that place; the plugin keeps it
for every document you have listened to.

- Reading resumes at the **start** of that sentence, never half way into it.
- Nothing is drawn in the document and nothing is added to your annotations.
- A document you have never listened to starts from the page you are
  looking at.
- Positions stay on this computer until you switch on *Sync reading
  positions between computers* ([Backup and sync](#backup-and-sync)); then
  they follow you: stop on one, press `Shift+Space` on another, and reading
  continues at that sentence.

## Settings

### Player

- **The player** is the plugin's in every document; Zotero's original
  player no longer appears. Click the red headphones icon in the reader to
  open it and start reading; click again to stop and close it. Where the
  player cannot load, a message says so and nothing is read: turn
  OpenReader off under Tools → Plugins to read with Zotero's own player
  meanwhile.
- **Bottom bar, Top bar, Floating panel** are available in Settings and
  from the player's layout button. A bar lies over the top or bottom edge
  of the document, so opening, closing or switching the player never
  resizes or blurs the page; following keeps the sentence being read out
  from under it, and Zotero's find bar opens below the top bar. The strip
  under a bar stays covered at the very start or end of a document. The
  floating panel can be dragged. The top bar is the default when no layout
  has been saved; existing choices are kept.
- **Provider, language, voice, speed and volume** use the same choices as
  the voice browser and keyboard shortcuts. Hearts on the left mark the
  same favorites as Settings.
- **Replacements** — the **A→B** button, left of the layout button in a
  bar and at the bottom-left corner of the floating panel, opens this
  document's replacements and the global ones.
  [Tutorial](tutorials/replacements.md).
- **Floating controls** include four sentence/paragraph skip buttons around
  Play/Pause. **Options** at the upper left, or **Shift+O**, hides or shows
  the provider, language and voice rows; **Layout** is at the upper right.
  Each opening follows *Open the player expanded* in Reading settings.
- **Floating menus** open below their button when they fit, above otherwise.
  If neither side fits, the larger side gets a shorter, scrollable menu.
  Language and voice search boxes stay visible while choices scroll in all
  three layouts.
- **Estimated remaining reading time** appears in every layout, enabled by
  default under Reading settings. One compact line shows the document and
  the time to the next contents heading, including nested headings. It sits
  above the speed controls in Floating and after volume in Top and Bottom.
  Starting at selected text still counts to the end of the document. Times
  wait for enough ordinary reading audio before appearing. During normal
  reading they hold or decrease gradually; manual pauses and network waits
  do not count down. Changing voice, speed or reading position starts a new
  estimate. Sections without reliable boundaries are omitted.
- **Speed controls** in the player, Settings and keyboard shortcuts change
  by 0.05×, within the existing 0.5×–3× range.
- **A / M** controls following in a single pane. **A** follows the narration;
  **M** leaves scrolling to you. Scroll while listening in A to browse
  temporarily. If you can still see part of the sentence or line just read
  when the next one starts, A resumes. Click A or press `Shift+M` to stay
  in M until you switch back. Hover over M to tell which applies.
- **Split view** shows **P** (partial automatic) when one pane follows.
  Scroll one pane to a figure while the other follows the narration.
  Browse the second pane too and the Player shows M. Click P to bring
  both panes back and follow. Starting a new split reading session uses
  the saved A/M default. Pausing and continuing keeps each pane's choice.
- **Click M or press `Shift+M`** to return to the spoken sentence and follow
  again. `Shift+M` switches both ways, like the player control.
  `Shift+Enter` returns and switches to A; `Shift+R` returns once without
  changing A/M. Skipping in M changes what is read without moving the page.
  These controls do not start paused audio. Each open document keeps its
  choice; closing and reopening uses the default from settings.
- **Theme and controls** follow the reader's appearance. Loading and
  playback errors appear in the player; an error can be opened for details
  and a retry.
- **A Zotero voice's remaining time** sits at the right of the voice
  button, and beside each Zotero voice in the voice list; it turns red
  under 3 minutes.
- **When a Zotero tier's time runs out**, or it reaches Zotero's daily
  limit, the tier is switched off: every player reading with it closes, in
  every tab, and a reminder over the document says so — with an **Add more
  time** link when time ran out. Enable it again in the settings once you
  have more time, or the next day. If Zotero refuses a dear voice while
  some time is left, nothing is switched off: the reminder suggests a
  cheaper voice.

Everything is under **Edit → Settings → OpenReader**.

### Highlight

<p align="center"><img src="assets/settings-highlight.png" width="520" alt="The Highlight group"></p>

- *Sentence* and *Word* are two switches, both on to begin with: the word
  being spoken in its color, its sentence in the sentence color under it.
  One off leaves only the other; the last one on cannot be turned off.
- A color and an opacity for each — for Zotero's own voices too. The
  default is a blue word on a yellow sentence, both at 70 %; *Restore
  default colors* brings it all back, the switches included.
- While audio is being prepared, the next readable sentence appears in the
  sentence color, even with only *Word* on. During a sentence or paragraph
  pause, the mark stays where reading stopped until the pause ends.
  Pausing or a failed request keeps the waiting sentence marked while the
  Player is open. Each pane keeps its Follow choice.
- The preview is painted in your reader's theme.
- Zotero's own **Highlight current** setting (Settings → General → Read
  Aloud) follows this choice and is greyed out while Zotero-OpenReader is
  installed; there is no paragraph level.
- A voice without word timing highlights the sentence whatever the
  switches say.
- The word lights up when it is heard: on wireless headphones it waits for
  the sound, and it stays where it is while the sound stalls.

### Keyboard shortcuts

<p align="center"><img src="assets/settings-shortcuts.png" width="420" alt="The Keyboard shortcuts group"></p>

**`Shift+Space` is the only key you need** — one key, whatever the reader is
doing:

- Text selected: reading starts there.
- Nothing selected, a document you have listened to before: reading picks up
  at [the sentence you stopped on](#resume-where-you-stopped).
- Nothing selected, a document you have never listened to: reading starts
  from the page you are looking at.
- Read Aloud already playing: it pauses; pressed again it goes on from the
  same sentence — or from the selection, if you made one while it was
  paused.

- **Waiting for playback** shows “Preparing…” until audio starts, including
  when resuming or moving to another sentence. Fast starts and configured
  sentence pauses do not flash a notice. A voice-switching notice takes
  priority while a new voice is being prepared.

- **Player layout — `Shift+P`** cycles Top bar → Bottom bar → Floating
  panel while the player is open, playing or paused. All players
  share the layout, and it is remembered after restart. Holding the key
  switches only once; typing in a text field leaves the layout alone.
- **Faster / slower — `Shift+C` / `Shift+X`** support holding the key to
  repeat at your system's keyboard rate, in 0.05× steps within 0.5×–3×.
- **Return and follow — `Shift+Enter`** goes to the reading position and
  switches to auto-scroll. **Return once — `Shift+R`** goes there without
  changing A/M. Both work while reading or paused.
- **Switch A/M — `Shift+M`** switches the current document's following
  while the player is open. Switching to A also locates the current sentence;
  paused audio stays paused. **Scroll style — `Shift+A`** cycles through
  scrolling at every line, at every sentence and when outside the view,
  without changing A/M.
- **Custom keys** — record another binding, clear it, or restore defaults
  in Keyboard shortcuts. Held speed changes also work with custom keys.

**`Shift+S` stops Read Aloud everywhere** — every tab's player closes at
once, a short message says how many, and each tab keeps its place for the
next time. While no player is open the key keeps its usual meaning.

**`Shift+W` turns the word highlight on and off** without leaving the
document — the *Word* switch of the [Highlight](#highlight) section. It
takes effect on the sentence being spoken, in every tab, and stays until
you change it again; a short message says what is highlighted now. Turning
it off never leaves the page bare: the sentence comes on. A voice without
word timing keeps highlighting the sentence either way, and the message
says so.

**`Shift+H` / `Shift+U` highlight or underline the sentence being read**,
playing or paused, as an annotation of the document, with its popup open
for a comment. Early in a sentence, the one just finished is annotated
instead. With no reading open the keys keep their usual meaning.

- **Previous / next voice** — `Shift+,` / `Shift+.` cycle through the
  player's current voice list, wrapping at either end. Choosing a voice in
  the player uses the same switching behavior.
- **While playing**, the old voice reads on only with the audio it already
  has, and asks your provider for nothing more. The new voice takes over at
  a word boundary or between sentences once it is ready; where the old
  voice runs out first, the reading waits for the new one. The player shows
  the new voice at once, and a message names the voice reading and the
  voice being prepared until the new one takes over.
- **While paused**, the new voice prepares silently. Press Play to continue
  with it after the paused word if it is ready; otherwise the old voice
  resumes until the new one is ready. Without reliable word alignment,
  the old voice finishes the sentence before switching.
- **Skipping, or starting somewhere else** (`Shift+Space` on a selection),
  keeps the switch. The sentence you land on is read in the new voice if
  its audio is ready, in the old voice if it already has that sentence,
  and otherwise after a short wait for the new voice.
- **While a voice is preparing**, another selection cancels the previous
  request and only the latest choice takes effect. A failed preparation
  keeps the original voice, which reads on, and shows a message. Changing
  speed or closing the player cancels the pending switch, and a message
  says so; the player shows the original voice again. Preparation may use
  your provider's quota even if you change your mind.
- **Choosing another provider or language** in the player chooses no voice:
  reading pauses, a message says why, and the voice list opens for you to
  pick from. A provider keeps the language when it has exactly that one;
  otherwise the language list opens first. Play stays grayed out until a
  voice is chosen, and the voice keys pick the first or last voice of the
  list.
- **Once you choose the voice**, reading stays paused, and nothing is asked
  of your provider until you press Play, which reads the sentence you
  paused in from its start. Close the player before choosing, and the
  document keeps the voice it had.

### Voice browser

<p align="center"><img src="assets/settings-voices.png" width="700" alt="The voice browser: provider, language and voice columns"></p>

Every voice Read Aloud can use, in the player's own three steps —
provider (or Zotero's Standard / Premium), language, voice.

- **▶** plays a short sample, **♥** marks a favorite.
- A click on a row sets the **global default voice**. Each document copies
  it on first open, then keeps its own voice. Changing the voice in the
  player affects only that document.
- **Speed** is the player's own slider (0.5×–3×); **Volume** is how loud
  Read Aloud plays, 100% being Zotero's own level.

<details>
<summary><b>Favorites, samples, the default voice</b></summary>

- **Every enabled provider has a column** — `(0)` while it lists nothing —
  and **Zotero Standard** and **Zotero Premium** are Zotero's own, each
  while its switch is on; multilingual voices sit under "Multiple
  languages", first in the language column.
- **Every region and dialect is a language of its own**, here and in the
  player: Chinese (Hong Kong) beside Chinese (China), Chinese (Liaoning).
  Each is named as the OpenReader app names it.
- **▶** — a sample in the voice's own language: your voices cost one short
  request, Zotero's own cost nothing.
- *Offer only favorite voices* trims the player to the marked
  ones **for every provider** — a provider you marked nothing in leaves
  the player's first dropdown, Zotero's own two included. With nothing
  marked, or once the player confirms no favorites are offered, everything
  is offered again without choosing a voice. If a favorite's provider is
  still loading or cannot be reached, the filter stays in effect. A
  connection error names the provider. While the switch is on, only a
  favorite can be the default, and the switch stays off while the default
  is not one.
  Favorites travel with the settings backup.
- The hearts show in the player's voice list too, favorites first, and a
  click on one marks or unmarks that voice. While *Offer only favorite
  voices* is on, a change that would take away the voice a tab is reading
  with is refused until that tab's player is closed.
- A click on the default row clears the default. Choose one before reading
  a document that has no saved voice. If a saved voice becomes unavailable,
  choose another voice in that document's player; no replacement starts
  automatically. When the voice's provider cannot be reached or refuses
  the key, the player says so instead, and the document keeps its voice
  for when the provider is back.
- The **Speed** slider plays the samples at that speed, and releasing it
  makes that the speed Read Aloud starts with — at once in a document that
  is playing. Changing the speed costs nothing and leaves the pitch alone.
- **Volume** (0–100%) applies to every voice, Zotero's Standard and
  Premium included, and to the samples; a change lands on the sentence
  being spoken, in every open tab. `Shift+↑` / `Shift+↓` move the same
  number while Read Aloud is open.
- **Changes during reading** — settings that leave every current reading
  session unaffected can be changed immediately. A change affecting a
  session names its tabs and offers *Close and continue*: the player
  closes in just those tabs, each tab stays open and keeps its place, and
  the change goes through. Paused and background tabs count too. Turning
  a provider on never waits. Playback is never stopped without that
  press.
- **Voice lists** update without interrupting or replaying the current
  sentence. A voice in use cannot be removed from the list or have its
  provider disabled or reconfigured during that reading session.
- **Restore and sync** — a settings backup is restored completely or
  refused completely if it would affect reading. Background settings sync
  applies unaffected changes and holds affected changes until those
  reading sessions end.

</details>

### Reading

<details>
<summary><b>Expanded player, document voices, pauses, brackets, replacements, text cleaning, prefetch, cache, a page's first line, a sentence split in two</b></summary>

- *Open the player expanded* — show the floating panel's provider, language
  and voice rows whenever it opens. On by default. Options or Shift+O
  changes this opening only. Changes to the setting apply at the next
  opening.

- **Document voices** — separate attachments keep separate voices, even
  under the same library item. The global default and document voices
  travel with settings backups and sync. Synced voice changes take effect
  the next time reading starts; they do not change the voice mid-session.
- *Use one speed everywhere* — one speed for every document and every open
  tab, the global speed, set from the player's slider, the shortcuts or the
  settings slider. It travels with settings backups and sync; a speed
  changed on another computer takes effect here once every player is
  closed. Off, Zotero keeps a speed per document language, on each
  computer.
- *Pause between sentences* — how long every voice waits before the next
  sentence of the same paragraph, whatever its provider, at 1× speed;
  reading faster shortens it in step. On at 200 ms by default. Off, no
  pause.
- *Pause between paragraphs* — the whole pause where a paragraph begins, in
  place of the pause between sentences there, even when it is the shorter
  one; at 1× speed, shortened in step with the speed. On at 200 ms by
  default. Off, no pause.
- *Skip EPUB footnote markers (beta)* and *Skip EPUB footnotes (beta)*
  are independent and both start off. The first skips in-text markers
  that point to notes. A Replacement giving a marker its own spoken text
  takes precedence. The second skips the note text, including endnotes.
  Starting in a skipped note moves to the next passage, or ends the
  reading if it was the last one. Changing either setting offers to close
  the affected EPUB players first.
- *Skip EPUB citation markers (beta)* skips linked reference numbers
  such as `[24]` and `[1, 2]` when the book identifies them as citations.
  The bibliography and unlinked numbers stay in the reading. This switch
  starts off and works independently of the footnote switches. An
  explicit Replacement can still give a citation a spoken label.
- *Skip EPUB tables (beta)* starts off. Turn it on to skip the tables
  Zotero recognizes in any EPUB. You may miss notes in cells or passages
  laid out in a table. Separate titles and notes follow your usual
  reading settings. Starting or resuming inside a table moves to the
  next readable passage, or ends the reading if nothing follows.
- *Skip PDF footnote markers (beta)* and *Skip PDF footnotes (beta)* both
  start off. Choose whether to skip identifiable markers and whether to
  skip confirmed note text. Reading checks the starting page first and
  checks other pages in the background. A note identified after its
  sentence starts finishes playing and can be skipped on the next visit.
- *Skip PDF tables (beta)* starts off. Turn it on to pass over recognized
  tables, including identifiable titles, repeated headings, continuation
  captions and table notes. You still hear references in the text and
  passages whose connection to the table is unclear. Starting or resuming
  inside a skipped passage moves to the next one, or ends the reading if
  nothing follows.
- *Skip PDF figures (beta)* and *Skip EPUB figures (beta)* both start
  off. Turn either on to pass over identifiable illustrations, including
  their labels, captions and notes. References in the surrounding prose
  and inline words still play. A caption or note whose figure is unclear
  can still be read. Starting inside a skipped figure moves to the next
  passage or ends the reading if nothing follows.
- *Remove enclosing brackets when reading* — on by default for every voice,
  with `<> []` as the default pairs. A pair is removed wherever it encloses
  text, and the words inside are read: `He cast [Fireball] at the wolf.` is
  read as `He cast Fireball at the wolf.` A bracket without its partner
  stays, and so do `<` and `>` written as comparisons, as in
  `x < 5 and y > 3`. Turn it off to edit the pairs, separated by spaces,
  then check it to validate and enable. Invalid input offers a choice to
  use the defaults or keep editing. The document is unchanged. Stop and
  reopen Read Aloud after a change.
- *Global replacements* and *Document replacements* are both on by
  default. **Edit…** opens the global rules. Use **A→B** in the player to
  edit a document's own rules, which take priority. You can turn either
  set off without losing your rules. Changes apply while reading. Both
  switches and lists travel with settings backup and sync.
  [Tutorial](tutorials/replacements.md).
- **Text cleaning** — whitespace between Chinese characters, or between a
  Chinese character and Chinese punctuation, is removed automatically in
  every document and voice. The document and highlight positions stay
  unchanged, as do English and numeric spacing and Replacements' Read as
  text. There is no switch; deliberate Chinese spacing may also disappear.
  Use a Replacement to preserve a phrase's intended reading.
- *Custom prefetch* — the sentences ahead are fetched while the current one
  plays, for every voice, so playback does not wait for the server. On, you
  set *Prefetch … sentences ahead* (3 to 20) and *Send … requests at once*
  (1 to 5); off, the reading uses their defaults, 10 and 3. At two or more
  requests at once, the second sentence can start loading 50 ms after the
  first request, so a short first sentence is easier to follow without a
  wait. Use one request at once for a server that handles one sentence at
  a time. A sentence
  fetched ahead and then skipped is still billed on a paid provider, and
  uses credits on Zotero's Premium voices.
- *Cache synthesized audio* — skipping back or reopening a document costs no
  new request. In memory (64 MB); a Zotero restart empties it.
- *Read a page's first line when Zotero would skip it* — a sentence that
  runs onto the next page can lose that page's first line: Zotero reads
  straight past it, and the join sounds like a sentence. On, the line is
  read and highlighted like any other. Off if a page header is ever read
  aloud; a change applies to documents opened from then on.
- *Read a sentence Zotero split in two as one* — Zotero sometimes breaks a
  paragraph in the middle of a sentence and reads the halves as two
  sentences, with a pause between them. On, the halves are read and
  highlighted as one. Off if two paragraphs are ever read as one; a change
  applies to documents opened from then on.

</details>

### Scrolling

<details>
<summary><b>Default scrolling, auto-scroll style, the reading line, browsing while listening, return and skip</b></summary>

- *Default scrolling* — choose *Auto-scroll* (the default) or *Manual-scroll*
  for newly opened PDF, EPUB and web snapshot tabs. Manual-scroll starts
  them in M.
  A new reading session in split view also uses this default. The default, the
  auto-scroll style and the reading line are backed up and synchronized;
  each pane keeps its current choice locally.
- *Auto-scroll style* — for PDFs (Reading Mode included), EPUBs and web
  snapshots, choose *Scroll at every line* (the default), *Scroll at every
  sentence* or *Scroll when outside the view*. These styles apply to each pane that follows.
  Press `Shift+A` to cycle through them; the current style appears briefly.
- *Scroll at every line* — each time the highlighted word moves onto a
  new line, that line comes to the reading line, so the line being read
  stays at one height. A sentence that starts on the line where the last
  one ended does not move the page. Without a highlighted word (a voice
  without word timing, or the word highlight switched off) it scrolls at
  every sentence instead. Paginated EPUBs turn the page when the word
  reaches the next one.
- *Scroll at every sentence* brings the whole sentence to the reading line
  when it starts; *Scroll when outside the view* leaves fully visible
  sentences in place and brings them to the reading line only when
  clipped. Neither moves a fitting sentence word by word.
  Sentences taller than the view start at their beginning, then follow
  the current word when real word timing is available; without it, only
  the beginning can be located reliably. Paginated EPUBs keep their pages.
- *Reading line* — how far down the view auto-scroll places the sentence,
  or with Scroll at every line the line being read: 0% against the top,
  50% centered, 100% against the bottom; 30% by default. A lower value
  leaves more of the text ahead in view. Every style and returning to the
  reading position use it. A sentence that fits the view is never cut
  off, except with Scroll at every line, where the earlier lines of a
  sentence can leave the top when the line is near 0%. The player's top
  or bottom bar does not count as view. Near the start or the end of a
  document the sentence may stop short of the line. Paginated EPUBs turn
  by page and are unaffected.
- *Browse while listening* — in a single pane, scrolling, turning a page
  or navigating by outline or search takes A to temporary M. At each new
  sentence, A resumes if any text of the sentence just read is still visible.
  With *Scroll at every line* and a highlighted word, the same rule applies
  to lines. Two sentences on one line count as one line. While you are
  scrolling, or if the text is out of view, M stays on until a later
  sentence or line qualifies. A waiting highlight alone cannot restore A.
- *Stay in manual scrolling* — click A, choose Manual-scroll as the default
  for new tabs or browse from A while paused. Scrolling again keeps M.
  Pausing, continuing, skipping and returning once preserve either kind of M.
  Stopping or opening a split ends the chance to resume automatically.
  Automatic scrolling, zoom and window changes do not themselves enter M.
- *Return and skip* — `Shift+R` locates the current sentence once and leaves
  the follow choice unchanged. In P it locates only the following pane.
  In split M it locates the last pane used. `Shift+Enter` locates it and switches to A. In A, skipping
  a sentence or paragraph locates the new sentence; in M it changes only
  what is read. With Scroll at every line, a return brings the line being
  read to the reading line. Paused audio stays paused. Paginated EPUBs
  navigate by page; document boundaries and oversized sentences may keep
  the sentence short of the reading line.

</details>

### Backup and sync

**WebDAV** — one folder of your own, used by the sync and by the server
backup below.

- Enter the folder's address, your user name and password, and press
  *Enable*: it checks the connection first, and the sync and the server
  backup use the folder only while it is on.
- While the folder is on its fields are locked — *Disable* to edit them.
  While it is off, the sync and the server backup below are greyed and do
  nothing; their switches keep their ticks for when it is back on.
- *Test connection* probes without switching anything on.
- *An `http://` address* is not encrypted: the password and the settings
  sent there, API keys included, can be read on the way. *Enable* and
  *Test connection* say so every time, and the folder still works.

<details>
<summary><b>WebDAV URL examples</b></summary>

The URL is a folder; *Enable* creates it if it does not exist yet.
Nextcloud:
`https://cloud.example.com/remote.php/dav/files/<user>/zotero-openreader/`;
Jianguoyun: `https://dav.jianguoyun.com/dav/zotero-openreader/` with an app
password.

</details>

**Sync** — what follows you between computers on its own, both ways.

- *Sync reading positions between computers:* stop listening on one
  computer, press `Shift+Space` on another, and reading goes on from that
  sentence. Every computer sharing the folder and the same library stays in
  step, and turning it on loses no bookmark, whichever computer it came from.
  On by default.
- *The OpenReader app on your iPhone:* with the app set to the same WebDAV
  folder, [OpenReader](https://github.com/xujialiu/OpenReader) shares the
  same reading positions, both ways, while *Sync reading positions between
  computers* is on.
- *Sync settings between computers:* a change on one computer reaches the
  others within seconds, and theirs reach it, with nothing to restore. Off
  by default.
- *What stays on each computer:* a voice server at a local or home-network
  address, the *System voices* switch, and the WebDAV folder itself,
  whether it is on included.
- *Two computers change the same setting:* the later change wins.
- A provider the sync brings a change to, but that cannot work on that
  computer, stays off there and says why.

**Backup** — one-way copies, restored by hand.

- *Backup settings…* and *Restore settings…* keep every setting as one
  file; *Export reading positions…* and *Import reading positions…* carry
  the bookmarks as another. Restoring settings replaces them all; importing
  positions only takes the newer ones.
- *Keep a backup of this computer's settings on the server* refreshes this
  computer's own copy in the WebDAV folder a few seconds after any change;
  *Back up to the server now* writes it by hand, and *Restore settings from
  server…* brings any computer's copy back. A backup, not the sync: nothing
  changes anywhere until you restore it.
- A provider, or the WebDAV folder, that cannot work on the computer you
  restore to stays off and says why.
- Restoring a backup counts as changing every setting in it, so with the
  sync on it reaches your other computers too.

## Troubleshooting

<details>
<summary><b>Common problems</b></summary>

- **"Cannot reach Kokoro at http://localhost:8880. Is the server running?"**
  (or *Cannot reach Fish Speech at …*): the server is down or listening at
  another address — the line names the one it tried; `docker ps` should
  list the server; see its tutorial.
- **Voices play but nothing is highlighted word by word.** Turn on **Word**
  in *Settings → OpenReader → Highlight*. Choose a voice with word timings,
  such as **Fish Audio: S3 Pro (free)** on OpenRouter, a direct Fish Audio
  voice, Kokoro, Speechify or an Azure voice without *MAI-Voice-2* in its name.
- **With an Azure voice named *Dragon Latest*, the word highlight jumps
  to the paragraph's last word about ten seconds in** and stays there
  until the next paragraph. It is the voice, not the plugin: Azure's other
  voices — *Dragon HD Flash*, Multilingual, the plain ones — track every
  word.
- **"An unknown error occurred" part-way through a document** with an
  OpenAI-compatible server: the server failed on one segment; check its log.
- **The plugin's voices are missing after a Zotero update.** An update can
  take them out until the plugin catches up; Zotero's own keep working.
  Open an
  [issue](https://github.com/xujialiu/Zotero-OpenReader/issues) with the Zotero
  version.

</details>

## Compatibility

- Zotero 10 or 11 on the desktop, including source builds. Zotero 10 has
  been tested on Windows and macOS, and Zotero 11 on macOS. Linux is untested.
- **Local HTML** — compatibility fixes help with imported or linked HTML
  that displays but cannot be read aloud, without changing the original
  file or attachment settings. These fixes cover files up to 16 MB, not
  every HTML page. If preparation fails, close and reopen the document to
  retry.

## Development

```
npm install
npm test          # vitest, also builds build/Zotero-OpenReader.xpi
npm run typecheck
npm run build
```

[notes/NOTES.md](notes/NOTES.md) records the Zotero internals the plugin relies on and
every incident so far.

## Acknowledgments

- Developed with the help of
  [introfini/mcp-server-zotero-dev](https://github.com/introfini/mcp-server-zotero-dev),
  the MCP bridge that drives Zotero from the outside.

## License

[AGPL-3.0](LICENSE), the same license as Zotero itself. Not affiliated with Zotero.

Contributions are accepted on the terms in [CONTRIBUTING.md](CONTRIBUTING.md),
which also let the author ship them in his
[OpenReader app](https://github.com/xujialiu/OpenReader) for phones and tablets.

## Buy me a coffee

<a href="https://buymeacoffee.com/xujialiu"><img src="https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png" height="60" alt="Buy me a coffee"></a>

## Sponsors

Thanks [vovakyan](https://github.com/vovakyan) and other anonymous sponsors!

If you sponsored anonymously and would like your name here, email me at
[xujialiuphd@gmail.com](mailto:xujialiuphd@gmail.com).
