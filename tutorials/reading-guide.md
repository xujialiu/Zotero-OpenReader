# Listening in Zotero

**English** · [简体中文](reading-guide.zh.md)

[Install OpenReader and set up Fish Audio](../README.md) to get started.
Use this guide to change voices, follow a paper as you listen, or pick up
on another device.

## Choose a voice

In **Settings → OpenReader → Voice browser**, choose a provider and
language. Use **▶** to preview a voice, **♥** to save it as a favorite,
and click its name to make it the default for new documents.

<p align="center"><img src="../assets/settings-voices.png" width="700" alt="Voice browser with columns for provider, language and voice"></p>

- **Change one document.** Choose a voice in its player. The document
  remembers it even if you change the default later.
- **A voice is missing.** Check that the provider is enabled and the
  language is right. If you show only favorites, mark the voice with **♥**
  in Settings or turn off the filter.
- **Add a Fish Audio voice.** If Fish Audio is on, click **Disable** first.
  Turn on **Manual voices** to paste a public voice link or ID, or
  **Your voices** to use voices you created. Click **Enable** when done.
  [Fish Audio voice guide](fish-audio.md#voices)

## Switch models

To change the model for Fish Audio, go to **Settings → OpenReader →
Fish Audio → Model**. To use different models for different documents,
choose **All models** and pick a model and voice in each document's
player. Check the model name even when two voices have the same name.
Preparing speech with a paid model can incur charges.

If you change **Model** in Settings while listening, OpenReader asks
before closing the affected players.

- **Cancel** keeps the current model and playback.
- **Close and continue** stops reading and applies the change. Your tabs
  stay open and keep their places. If the saved voice belongs to another
  model, choose a voice under the new model in the player to continue.

## Follow the text

In **Settings → OpenReader → Highlight**, turn **Word** or **Sentence**
on or off and adjust their colors. If only the sentence lights up,
check that **Word** is on and the voice supports word highlighting.
On macOS, built-in system voices highlight the sentence.

<p align="center"><img src="../assets/settings-highlight.png" width="520" alt="Word and sentence switches with color and opacity controls"></p>

- **Look at a figure while listening.** Press **Shift+M** for manual
  scrolling. Press **Shift+R** to see the current sentence once, or
  **Shift+Enter** to return and follow along.
- **Use split view.** Scroll one pane to a figure and let the other follow
  the text. The player shows **P** while one pane follows. Click **P** to
  bring both panes back.
- **Skip interruptions.** In **Reading**, choose whether to skip footnotes,
  figures and tables separately for PDF and EPUB. These options are in
  beta. Check the page if you miss a passage laid out as a table.
- **Correct a pronunciation.** Click **A→B** in the player to add a
  [replacement](replacements.md). You can hear “Doctor” while “Dr.” stays
  highlighted on the page.

## Keyboard shortcuts

Change the defaults in **Settings → OpenReader → Keyboard shortcuts**.

| Press | Action |
| --- | --- |
| Shift+Space | Start from selected text, resume, or pause |
| ← / → | Previous / next sentence |
| Shift+← / Shift+→ | Previous / next paragraph |
| Shift+X / Shift+C / Shift+Z | Slow down / speed up / reset speed |
| Shift+↓ / Shift+↑ | Lower / raise volume |
| Shift+, / Shift+. | Previous / next voice |
| Shift+W | Toggle word highlighting |
| Shift+R / Shift+Enter | Return once / return and follow |
| Shift+M / Shift+A | Toggle manual scrolling / change auto-scroll style |
| Shift+P / Shift+O | Change layout / toggle options in the floating panel |
| Shift+H / Shift+U | Add a highlight / underline annotation |
| Shift+S | Close the players in all tabs |

**Shift+H** and **Shift+U** save annotations in the document. If you press
one just as a new sentence starts, it marks the sentence you just heard.

## Backup and sync

To continue on another computer, open the same document from the same
Zotero library. On each computer, go to **Settings → OpenReader → WebDAV**,
enter the same private HTTPS folder address and your login details, then
click **Enable**.

- **Reading positions.** Turn on **Sync reading positions between computers**.
  Stop on one computer and press **Shift+Space** on the other. The
  [OpenReader app](https://github.com/xujialiu/OpenReader) on iPhone can
  use the same folder for EPUBs and PDFs. For a PDF, import the same
  original file on both devices. A new export, even with the same title,
  can count as a different document.
- **Continuing a PDF.** Update both apps. Read on and pause to share a new
  position. Older desktop positions stay available on your computers.
  The folder receives the sentence and a little surrounding text, so
  keep it private. The other device starts at the beginning of its own
  sentence and may repeat a few words. If it cannot tell which passage
  you meant, it tells you and keeps your local place. Select the passage
  yourself to choose a different start.
- **Settings.** Enable **Sync settings between computers** only if you want
  changes on one computer to reach the others. Settings can include API keys.
- **Local backup.** Under **Backup**, use **Backup settings…** and
  **Export reading positions…** to save two separate files. Restoring
  settings replaces the current settings. Importing positions keeps the
  newer place for each document. Keep these files private.

## Upgrading

Restart Zotero after updating. If voices are missing, check the provider
in OpenReader settings and choose a voice in the player.

- **Version 1.12.11 or earlier.** Install
  [1.17.2](https://github.com/xujialiu/Zotero-OpenReader/releases/tag/v1.17.2)
  and start Zotero once before installing the latest release. This keeps
  older OpenAI, Xiaomi MiMo and OpenAI Compatible settings and, for 1.9.x
  or earlier, your reading positions. Restore any old settings backup in
  1.17.2 and make a fresh backup there.
- **Moving from the old OpenAI section.** Back up first if you also set
  up OpenAI Compatible. The two now share one server slot. The enabled
  setup wins. If both are on or both are off, OpenAI Compatible wins.
  The other setup is removed. Clear the old key before changing servers.

[Report a problem](https://github.com/xujialiu/Zotero-OpenReader/issues)
with your Zotero version, OpenReader version and the steps that led to
the problem. Leave out API keys and private text.
