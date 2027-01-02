# Zotero-OpenReader

The language of Zotero-OpenReader, a plugin for Zotero 10 and 11 that reads
documents aloud with the user's own text-to-speech services. The plugin began
on Zotero's Read Aloud and is moving off it piece by piece, so this glossary
names each piece of reading aloud and the things around it. Definitions only.
Decisions and their rationale are in `docs/design/` (for the owner) and
`docs/adr/` (for engineers and agents). Measurements are in `notes/`.

## Language

### The pieces of reading aloud

**Document analysis**:
Zotero's reading of a document's layout: which text is body text and which
is a header, footer or citation, and how a paragraph continues across
columns and pages. Always Zotero's.
_Avoid_: SDT, structure, layout analysis

**Segmentation**:
Cutting the body text into the sentences that are read one at a time, and
telling the language of the text.
_Avoid_: sentence splitting, chunking

**Segment**:
One unit of reading: a sentence, with its place in the document.
_Avoid_: chunk

**Footnote marker**:
A number, symbol or short label in the main text that points to a
footnote, such as `¹`, `[1]` or an asterisk.
_Avoid_: footnote (the note text), superscript (a typographic style)

**Footnote**:
An explanation or source note attached to a passage. For reading, this
includes notes at the foot of a page and endnotes collected at the end
of a chapter or book.
_Avoid_: footnote marker (the reference in the main text)

**Citation marker**:
An in-text reference to a bibliographic entry, such as the number in
`[24]`. Several citation markers can share a pair of brackets.
_Avoid_: footnote marker (points to a note), bibliography (the entries)

**Table content**:
The text in a table's cells, including row and column headings, notes
in cells and passages laid out in a table. A separate caption, notes
below the table and references in the surrounding text are outside it.
_Avoid_: table body (can exclude headings), table data (can imply numbers
alone)

**PDF table label**:
A title, continuation caption, heading or note that belongs to a PDF
table, including one placed outside its cells. A sentence referring to
a table is part of the surrounding text.
_Avoid_: table content (the text in cells), footnote (can refer to a
passage elsewhere)

**Figure**:
A standalone illustration, photograph, diagram or chart, numbered or
unnumbered. Its title, number, caption, alternative text, legend, axis
and panel labels, and notes that belong to it are part of the figure.
_Avoid_: image (can also contain a word, inline symbol or scanned page)

**Text cleaning**:
Built-in corrections to the text read aloud, such as removing extra
whitespace in Chinese, without changing the document. Distinct from the
user's Replacements.
_Avoid_: preprocessing, text normalization

**Text cleaning rule**:
One built-in correction, together with the document types and Providers it
applies to.
_Avoid_: built-in Replacement, preset Replacement

**Replacement**:
A rule that has the voice say other text in place of a piece of the
document's text, such as an abbreviation written out or a word spelled the
way it sounds. The highlight stays on the document's text. Replacements
apply one after another in their listed order, each only to the text the
earlier ones left unchanged.
_Avoid_: dictionary, pronunciation, text normalization, substitution

**Global replacements**:
The replacements set in the settings, for every document.
_Avoid_: global table, default replacements

**Document replacements**:
The replacements of one document. They come before the global
replacements in the order. Separate documents under the same library item
have separate ones.
_Avoid_: per-book table, book replacements, file replacements

**Engine**:
Everything between the segments and the highlight: fetching a segment's
audio, prefetch, decoding, changing speed, the pause between sentences,
playing, pausing, skipping, and what happens when audio fails. It is never
visible. Said alone, it is the plugin's own; Zotero's is Read Aloud's engine.
_Avoid_: controller, manager, backend, player

**Prefetch**:
Fetching the audio of the sentences after the one being read before the
reading reaches them, so it does not wait for the provider. Its two numbers
are the sentences ahead and the requests at once.
_Avoid_: read-ahead, warm, warm chain, preload

**Pause between sentences**:
The silence before the next sentence of the same paragraph, set in the
pane for every voice, at 1× speed. Off means none.
_Avoid_: sentence delay, gap

**Pause between paragraphs**:
The whole silence where a paragraph begins, in place of the pause between
sentences there, not added to it. Off means none.
_Avoid_: extra pause, paragraph delay

**Global speed**:
The one speed every document and every open tab reads at while *Use one
speed everywhere* is on, whichever player, shortcut or setting last
changed it.
_Avoid_: default speed, remembered speed

**Skip**:
Moving the reading back or ahead by a sentence or a paragraph, from the
keys or the player's buttons.
_Avoid_: jump, seek

**Jump**:
Starting the reading somewhere other than where it stands: at the
selection, or at a newer position from another computer or a phone.
_Avoid_: skip, reposition, seek

**Handoff**:
The reading passing from one voice to another: at a word both voices time,
otherwise at the start of a sentence, where the reading waits for the new
voice if the old one has no audio for it. While a handoff is pending the
old voice asks for no new audio, and a skip or a jump keeps it.
_Avoid_: swap, transition

**Highlight**:
The mark on the page that shows which sentence is about to be read or is
being read. A word highlight marks the word as it is spoken.
_Avoid_: spotlight

**Follow**:
Scrolling the document to keep the sentence about to be read or being
read on screen, and the choice between automatic and manual following.
_Avoid_: tracking

**Follow choice**:
Whether a document follows the narration automatically (A), leaves
scrolling to the reader (M), or uses partial automatic follow (P) in a
split view.
_Avoid_: scroll style, playback state

**Temporary manual follow**:
Manual follow (M) while browsing during narration in a single pane.
Automatic follow can resume as the narration advances.
_Avoid_: pause (the narration continues)

**Persistent manual follow**:
Manual follow (M) that stays in effect as narration advances naturally,
even when the spoken text is visible.
_Avoid_: permanent (the choice belongs to the open document)

**Partial automatic follow**:
The follow choice in a split view where one pane follows the narration
and the reader controls scrolling in the other. The Player shows P.

**Default follow choice**:
The initial follow choice for a newly opened document.
_Avoid_: global follow state

**Scroll style**:
When automatic following scrolls: at every line of text the highlighted
word moves onto, at every sentence, or only when the sentence is outside
the view. At every line scrolls at every sentence while no word is
highlighted.
_Avoid_: follow choice, manual mode

**Reading line**:
How far down the view automatic following places the sentence, or the
line of text, it scrolls to, as a percentage: the share of the space
around it that is left above it. 50% centers it.
_Avoid_: position (where reading stopped), offset, anchor, line (a line
of text)

**Player**:
The visible controls: play, pause, skip, speed, volume, the provider,
language and voice choices.
_Avoid_: popup (Zotero's own player), panel, bar (the names of its layouts)

**Layout**:
Where the player sits: the Top bar under the toolbar, the Bottom bar, or
the Floating panel. "Bar" and "panel" name a layout, never the player
itself.
_Avoid_: position (where reading stopped), variant

**Position**:
Where reading stopped in a document, kept so that reading resumes there on
the same computer, another computer or a phone.
_Avoid_: bookmark, progress

**Estimated remaining reading time**:
The estimated listening time left in the document, or in the selected
content when reading only a selection, at the current speed. It includes
pauses between sentences and paragraphs but excludes manual pauses and
network waits.
_Avoid_: completion time, document duration, countdown, time left (a Zotero
voice's)

**Reading section**:
The text from a table-of-contents heading to the next heading in reading
order, at any depth, or to the document end for the final heading.
_Avoid_: chapter (when the entry is not a chapter), spine item

**Estimated remaining section reading time**:
The estimated listening time from the current reading position to the end
of the current reading section at the current speed. Like estimated
remaining reading time, it includes sentence and paragraph pauses but
excludes manual pauses and network waits.
_Avoid_: section countdown, chapter duration

**Voice catalog**:
The voices currently offered in the player across enabled providers, with
their favorite marks. A global default voice or document voice may name a
voice that is not currently offered.
_Avoid_: voice list (the per-tab snapshot of it)

### Sources of voices

**Global default voice**:
The initial voice choice for a document that has no document voice yet.
_Avoid_: current voice, last-used voice

**Document voice**:
The voice choice belonging to one document, including its provider.
Separate documents under the same library item have separate choices.
_Avoid_: book voice, tab voice

**Provider**:
One source of voices and audio: a service, a server of the user's own, the
operating system, or Zotero Standard or Zotero Premium. Each is switched on
in the settings and, while it has voices, is listed in the player's first
dropdown, the provider dropdown.
_Avoid_: entry, vendor, engine, backend, tier (Zotero's word for its own
three), voice mode

**OpenAI Compatible**:
The Provider for one server of the reader's choice that accepts OpenAI's
speech requests. The server can be OpenAI's own service, a third-party
service or a server the reader runs.
_Avoid_: OpenAI (the service), custom Provider

**OpenRouter**:
The Provider through which one OpenRouter account offers voices from
several speech Models. A voice belongs to the Model that speaks it.

**Model**:
What a provider turns text into speech with. One provider can offer
several, each at its own price, and every voice is spoken by one of them.
Fish Audio calls a voice a model; here it is a voice.
_Avoid_: engine (the plugin's own), speech engine, voice model

**Language**:
One way of speaking that a provider offers voices in: a language and, where
the provider has it in more than one place, dialect or script, which one.
The player lists languages between the provider and the voice.
_Avoid_: locale, region, dialect, accent

**Multilingual**:
The language listed first under a provider, holding the voices that speak
whatever language they are given.
_Avoid_: Multiple languages, mul

**Zotero voices**:
The voices Zotero itself sells, Zotero Standard and Zotero Premium, paid
with credits on a Zotero account.
_Avoid_: native voices, cloud voices, official voices

**Credits**:
What a Zotero account holds to pay for the Zotero voices: one amount for
Zotero Standard and one for Zotero Premium, bought on zotero.org.
_Avoid_: balance, quota, minutes

**Time left**:
How long one Zotero voice can still read on its credits. Two voices paid
from the same credits can have different time left, since each has its own
price per minute; for Zotero Standard or Zotero Premium as a whole it is a
range, from its dearest voice's to its cheapest's.
_Avoid_: remaining reading time (the document's), balance

**Daily limit**:
How much the Zotero voices will read for one account in a day, whatever
its credits. Reaching it is not running out of credits.
_Avoid_: quota

### Zotero's side and the plugin's

**Read Aloud**:
Zotero's built-in reading feature: its player, engine,
segmentation, highlight and position. The name is used for Zotero's part
only.
_Avoid_: TTS (the technology), reader

**Reading**:
The plugin's own reading of a document, from the player through the
engine to the highlight, that runs without Read Aloud.
_Avoid_: playback, Read Aloud

**Reading session**:
One document being read, from play to stop, in one reader tab. One at a
time across all tabs.
_Avoid_: playback, stream

**Reading guard**:
Holding back a settings change that would affect a reading session in
progress, playing, paused or in a handoff, and naming the tabs it
affects.
_Avoid_: lock, block

### Between computers

**WebDAV folder**:
A folder on the user's own WebDAV server, through which the sync and the
server backup reach their other computers and the phone.
_Avoid_: WebDAV connection, server (alone), cloud

### The plugin and the app

**Zotero-OpenReader**:
This plugin. Inside Zotero, its name is shown as OpenReader.
_Avoid_: Zotero TTS, TTS (the technology), OpenReader (outside Zotero, where
it names the app)

**OpenReader**:
The reading app for phones and tablets that shares positions with the
plugin through the WebDAV folder. Inside Zotero, where OpenReader names the
plugin, it is the OpenReader app on your phone.
_Avoid_: OpenReader alone (inside Zotero)
