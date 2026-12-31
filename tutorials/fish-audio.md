# Fish Audio: cloned voices, a free model, word highlighting

**English** · [简体中文](fish-audio.zh.md)

[Fish Audio](https://fish.audio) is a voice-cloning service: every voice on
it was made from a short recording — by its users, or by you — and its
models speak 83 languages. The plugin's **Fish Audio**
section reaches it with one API key, and Read Aloud highlights word by
word with these voices, as it does with Azure's and Kokoro's. This page:
the key, what is free and what costs, and how a voice gets into the
player.

## The key

1. Sign in to [Fish Audio](https://fish.audio/app/developers/api-keys/)
   and create an API key. Copy it while it is visible.
2. In Zotero, go to **Settings → OpenReader → Fish Audio**. Paste the key
   into **API key**, choose a model and click **Enable**.

## The model

For a first listen, look for **s2.1-pro-free (free)**. Fish Audio can
change which model it offers for free. Check its
[current pricing](https://docs.fish.audio/developer-guide/models-pricing/pricing-and-rate-limits)
before you preview a voice. **s2.1-pro (paid)** uses API credit for
both previews and reading.

With **All models**, each document can use a different model and voice.
**Enable** and **Test connection** check your key without generating speech.

The paid models are billed to your **API credit**, the **Balance** under
**Developer → API Billing**, filled with **Top Up**. It is separate from
the website's own plan and credits under **Creative → Billing**. With no
API credit, previewing or reading with a paid Model can report
*Insufficient API credit*. Top up or choose a free Model to read.

If your model disappears, check **Model** before listening again.
Fish Audio [can use a paid model](https://docs.fish.audio/api-reference/endpoint/openapi-v1/text-to-speech-stream-with-timestamps)
when it no longer recognizes a saved choice.

## Voices

Voices appear under **Fish Audio** in the player's first dropdown, by name.
Only **Official voices** starts on; **Your voices** and **Manual voices**
start off. The three source switches work independently.

- **Official voices.** Voices published by **Fish Official** are listed
  automatically. Community voices are added only when you enter their
  Model IDs yourself.
- **Your voices.** Voices created by your Fish Audio account are listed
  without pasting their IDs: those on the **My Voices** tab of the
  website's **My Voices** page. A voice you only bookmarked or liked is
  not; add it by its Model ID.
- **Manual voices** shows the voices you enter in **Voices (Model IDs)**.
  Turning it off hides those voices and keeps their IDs.
- **Voices (Model IDs).** Fish Audio calls each voice's identifier its
  Model ID. Click **Model IDs** in the field label to open the
  [Fish Audio discovery page](https://fish.audio/app/discovery/). Open a
  voice's page, click **⋯** → **Copy Model Id**, and paste it here; the
  ID is also the last part of that page's address,
  `fish.audio/app/m/<id>`. Separate several with commas or spaces.
  The **?** beside the field points to that page. Existing pasted voice
  links still work. To edit the field, **Disable** the cloud block first,
  then **Enable** it again.
- To **change voice sources**, click **Disable** under Fish Audio.
  Choose the sources you want, then click **Enable**. If a player
  is open, disabling asks to stop reading first. A duplicate voice
  appears only once and stays listed as long as an enabled source
  supplies it.
- **Language.** Voices are grouped by their language, or under
  *Multilingual* when they list several. English voices with a
  published regional accent are grouped separately, such as English
  (United States), English (United Kingdom), and English (India).
  English voices without a region stay under English.
- **Default.** The model's own voice is included with **Your voices**, even
  if your account has no custom voices. Turn **Your voices** off to hide it.
  With all three sources off, no Fish Audio voices are available;
  **Test connection** still works. If a saved voice becomes unavailable,
  choose another voice before reading.
- To **refresh the voice list**, click **Enable** or **Test connection**
  under Fish Audio. Repeated openings reuse the loaded list until
  Zotero restarts. A failed list reload keeps the last successful voices
  with a warning; changing the API key does not reuse another account's
  list.

A manually entered voice whose page has gone is listed as
*(not found)* until you remove its ID.

## Good to know

- *A sentence takes about two seconds* to arrive, the first one of a
  session a little longer; the player fetches ahead, so reading is
  continuous.
- *A very long passage* — a paragraph without a period, a table read as
  one sentence — takes proportionally longer: a minute and a half of
  speech arrives in about forty seconds.
- *What is sent* is the sentence being read, and the id of the voice.
- *Speed* is the player's own slider, as with every voice; nothing is
  regenerated.
