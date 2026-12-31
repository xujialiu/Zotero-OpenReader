<p align="center"><img src="assets/icon.png" width="80" alt="Zotero-OpenReader icon"></p>
<h1 align="center">Zotero-OpenReader</h1>

<p align="center"><em>Text-to-speech for Zotero 10 and 11. Listen to PDFs, EPUBs and web snapshots while the words light up as you hear them.</em></p>

<p align="center">
  <a href="https://www.zotero.org"><img src="https://img.shields.io/badge/Zotero-10%2C%2011-green?style=flat-square&logo=zotero&logoColor=CC2936" alt="Zotero 10, 11"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases/latest"><img src="https://img.shields.io/github/v/release/xujialiu/Zotero-OpenReader?style=flat-square&label=Release" alt="Latest release"></a>
  <a href="https://github.com/xujialiu/Zotero-OpenReader/releases"><img src="https://img.shields.io/github/downloads/xujialiu/Zotero-OpenReader/total?style=flat-square&label=Downloads" alt="Downloads"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-blue?style=flat-square" alt="License"></a>
</p>

<p align="center"><b>English</b> · <a href="README.zh.md">简体中文</a></p>

<p align="center"><a href="https://github.com/xujialiu/Zotero-OpenReader/releases/latest"><b>Download the plugin</b></a> · <a href="tutorials/reading-guide.md">User guide</a></p>

<p align="center"><img src="assets/word-highlight.gif" width="720" alt="Read Aloud reading a paragraph: the word being read in blue, its sentence in yellow"></p>

<p align="center">If you like Zotero-OpenReader, give it a ⭐ on <a href="https://github.com/xujialiu/Zotero-OpenReader">GitHub</a> — it helps others find it.</p>

## Install

1. Download **Zotero-OpenReader.xpi** from the
   [latest release](https://github.com/xujialiu/Zotero-OpenReader/releases/latest).
   In Firefox, right-click the file and choose **Save Link As…**.
2. In Zotero on your computer, open **Tools → Plugins → ⚙ → Install Plugin
   From File…** and select the file. Restart Zotero. Look for **OpenReader**
   in Settings.

[Upgrading from an older version?](tutorials/reading-guide.md#upgrading)

## Start with Fish Audio S2.1 Pro

For your first reading, we recommend **S2.1 Pro** directly from
**Fish Audio**. Choose an official voice and follow each word
as you listen.

1. [Create a Fish Audio API key](https://fish.audio/app/developers/api-keys/).
2. Paste it into **Settings → OpenReader → Fish Audio**. Under **Model**,
   choose **s2.1-pro-free (free)** if available. Leave **Official voices**
   on and click **Enable**.
3. In **Voice browser**, choose **Fish Audio** and a language. Click **▶**
   to listen to a sample, then click the voice name to make it your default.
4. Open a paper or book and click the **red headphones** to listen.
   To start at a specific sentence, select it and press **Shift+Space**.

Check the **(free)** label before you listen. **s2.1-pro (paid)** charges
for samples and reading. [Fish Audio setup and pricing](tutorials/fish-audio.md)

Online services receive the text they read.
For offline listening, enable **System voices** on Windows or macOS.

## What it adds

- 🔖 **Pick up where you stopped.** Reopen a document and press
  **Shift+Space** with no text selected. Each document remembers its voice.
- ✨ **Follow the words.** Choose colors for the current word and sentence
  in **Settings → OpenReader → Highlight**. Voices without word timings
  highlight the sentence.
- 🎧 **Listen your way.** Adjust speed and pauses, skip footnotes or tables,
  and [teach a voice how to read a name](tutorials/replacements.md).
- 🔄 **Continue on another device.** Use your own WebDAV folder to share
  reading positions with another computer or the
  [OpenReader app](https://github.com/xujialiu/OpenReader) on iPhone.

<p align="center"><img src="assets/player.png" width="720" alt="OpenReader above a document, with voice, speed and volume controls"></p>

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| **Shift+Space** | Start, pause or resume |
| **← / →** | Go back or ahead one sentence |
| **Shift+X / Shift+C** | Slow down or speed up |
| **Shift+Enter** | Return to the current sentence and follow along |
| **Shift+W** | Turn word highlighting on or off |
| **Shift+S** | Stop reading in all tabs |

## Providers

| If you want to… | Try |
| --- | --- |
| Get started with word highlighting | [Fish Audio](tutorials/fish-audio.md) with **S2.1 Pro** |
| Try different models with one account | [OpenRouter](https://openrouter.ai/settings/keys) |
| Listen offline | **System voices** or [Kokoro-FastAPI](tutorials/kokoro-fastapi.md) |
| Use your own voice recordings | [Fish Audio](tutorials/fish-audio.md) or [Fish Speech](tutorials/fish-speech-server.md) |
| Use an account you already have | [Azure Speech](tutorials/azure-speech-free-tier.md), [Cloudflare Workers AI](tutorials/cloudflare-workers-ai.md), Speechify, Xiaomi MiMo or Zotero Standard / Premium |
| Connect your own server | **OpenAI Compatible** with [Chatterbox](tutorials/chatterbox-tts-server.md) · [Remote access](tutorials/remote-access-cloudflare.md) |

## Help

[User guide](tutorials/reading-guide.md) ·
[Switch models](tutorials/reading-guide.md#switch-models) ·
[Backup and sync](tutorials/reading-guide.md#backup-and-sync) ·
[Report a problem](https://github.com/xujialiu/Zotero-OpenReader/issues)

Keep your API keys and settings backups private. Both Zotero preferences
and settings backups store keys in plain text.

[About the project](docs/PHILOSOPHY.md) · [AGPL-3.0](LICENSE) ·
[Contributing](CONTRIBUTING.md) · [Engineering notes](notes/NOTES.md)

Zotero-OpenReader is independent of Zotero. Thanks to
[vovakyan](https://github.com/vovakyan) and our anonymous sponsors.
[Buy me a coffee](https://buymeacoffee.com/xujialiu) ·
[Request a sponsor credit](mailto:xujialiuphd@gmail.com)
