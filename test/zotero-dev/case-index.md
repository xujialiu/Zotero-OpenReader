[Checklist](README.md)

# Case index

One case, one behavior. Item numbers stay stable across moves; see
[history](history.md) when resolving an older report. Follow the
[checklist entry point](README.md) for the run sequence.

- [0. Before every live case — the baseline](baseline.md)

## The plugin and its settings pane

- [Install, in-place reinstall and reload](cases/plugin-lifecycle.md)
  — 1.1, 5.6, 5.7, 5.9–5.15, 5.16 (failed resume after reinstall, #595)
- [A tab open across an update keeps building its voice list (issue #131)](cases/update-open-tab-voices.md)
- [The settings pane: its layout, the About group and the help icons](cases/settings-pane.md) — 1.2, 1.4
- [The plugin's strings in Zotero's language](cases/localization.md) — 1.10–1.12
- [The plugin's icon](cases/plugin-icon.md) — 1.13
- [The plugin player: layouts, real controls, favorites and following](cases/plugin-player.md)
  — 5.3 (no speech after a frame failure, #541, local setup errors, #619)
- [A provider section: locked fields, Test connection and Enable](cases/provider-controls.md) — 1.3, 1.5, 1.6–1.6.2 (checked settings, #214)
- [Provider replies read as what they are: HTTP errors, login pages, long Segments, Azure keys (issues #198-#202)](cases/provider-replies.md)
- [The secret fields: covered, uncovered by the eye, and copyable](cases/secret-fields.md) — the masked half of 1.3

## Providers

- [Providers on first installation (issue #132)](cases/first-install-providers.md)

- [OpenAI moves to OpenAI Compatible (issue #306)](cases/compatible-upgrade.md)
- [Xiaomi MiMo and OpenAI Compatible (issues #113 and #115)](cases/openai-split.md)
- [System voices](cases/system-voices.md) — 1.8, 1.17, 1.18
- [Newly installed Windows voices appear after Test connection or Enable (issue #241)](cases/system-voice-refresh.md)
- [Exact Windows voice selection despite overlapping names (issue #243)](cases/system-voice-selection.md)
- [Cloudflare Workers AI](cases/cloudflare.md) — 1.14, 2.9, 3.15
- [Model menus and enabled Providers](cases/provider-models.md)
- [OpenRouter Model and voice selection](cases/openrouter.md)
- [Speechify](cases/speechify.md) — 1.15, 2.10, 3.22, 3.23, 3.28
- [1a. Fish Audio: the cloud voices](cases/fish-audio.md) — 1a.1–1a.8, 1a.14
- [1a. Fish Speech: a server of the owner's own](cases/fish-speech.md) — 1a.9–1a.13, 1a.15
- [1b. Fish Audio voice sources (issues #91, #216)](cases/fish-voice-sources.md) — item 10: Manual IDs across refreshes
- [1c. Fish Audio: the model (issue #182)](cases/fish-model.md)
- [1c. Fish settings refinement (issue #91, beta5)](cases/fish-settings-refinement.md)
- [Fish English voices under their regions (issue #91, beta5)](cases/fish-english-regions.md)
- [3h. Fish cloud short-text language hints (issue #98)](cases/fish-language-hints.md)
- [Kokoro word timestamps on rewritten words](cases/kokoro-word-alignment.md) — 3.24, 3.25
- [Thai word timestamps without spaces](cases/thai-word-timestamps.md)

## Voices

- [The Player can use a ready voice while another Provider is loading (issue #261)](cases/voice-catalog.md)
- [Retry across readers](cases/voice-catalog.md#retry-across-readers)
  — 7 (playback takes over, #551), 8 (changed Document voice, #561)
- [Independent document voices, global default, backup and sync, an unreachable provider, a pick while unavailable (issues #146, #179, #183)](cases/document-voices.md)
- [The voice browser: the listing, the default voice and speed](cases/voice-browser.md) — 1.9, 2.1, 2.2, 2.7
- [Favorite voices](cases/favorites.md) — 2.3–2.5, 2.8
- [Voice samples in the browser](cases/voice-samples.md) — 2.6, 2.11–2.13
- [The player's voice list](cases/reader-voice-list.md) — 3.1, 3.3
- [One regional list for the player and shortcuts (issue #106)](cases/player-voice-list.md)
- [Every region a language of its own, named as on the phone (issue #223)](cases/regional-languages.md)
- [One entry per provider in the player's first dropdown (issue #110)](cases/provider-tiers.md)
- [Zotero's Standard and Premium behind switches of their own (issues #111, #215)](cases/zotero-tiers.md) — item 12: external switch changes
- [Each Zotero tier's remaining time in the settings, with Add more time and Log in (issues #159, #140)](cases/zotero-credits.md)
  — local account change during Enable (#558)
- [A Zotero voice's remaining time in the player, and a tier switched off when it runs out (issue #140)](cases/zotero-time-left.md)
- [The player without a Zotero account (issue #130)](cases/signed-out-voices.md)
- [A voice list landing on the playing voice keeps the sentence](cases/unchanged-voice.md) — 3.27
- [The remembered voice](cases/remembered-voice.md) — 3.2, 3.11, 4.7
- [A PDF's raw /Lang tag](cases/raw-lang-tag.md) — 3.12–3.14
- [1d. Regional picks stay selected in PDF and EPUB (issue #91, beta6)](cases/regional-picks.md)
- [4a. Previous and next voice; a pick after an error or the end, the old voice's late answer, the sentence after the takeover (issues #95, #194, #196, #226)](cases/voice-switch.md)
- [4c. Voice-switch notice lifetime (issue #119)](cases/voice-notice.md)
- [An entry or language picked in the Player picks no voice (issue #224)](cases/entry-language-picks.md)
- [The Player shows the voice being switched to (issue #225)](cases/pending-voice.md)

## Reading

- [Starting and reopening a long book (issue #666)](cases/long-book-start.md)
- [Estimated remaining document, section and selection reading time (issue #148)](cases/remaining-time.md)

- [The Engine: every voice on the plugin's own engine (issue #133)](cases/engine.md)
- [Long tables start in independently playable pieces](cases/long-segments.md)
- [Playback on a fixture](cases/playback.md) — 3.4, 3.26
- [Local HTML reading compatibility (issue #228)](cases/html-compatibility.md)
- [3l. Playback preparation notice (issue #120)](cases/playback-notice.md)
- [Invisible text and empty audio](cases/silent-segments.md) — 3.6, 3.7
- [Prefetch and cache (issue #166)](cases/prefetch-cache.md) — 3.8,
  12 (pending Premium speech across tabs, #439), local cache recovery (#556)
- [The reading guard](cases/reading-guard.md) — 3.9,
  3.9.1 (Fish Audio key for OpenRouter, #466)
- [The pauses between sentences and paragraphs](cases/sentence-pauses.md) — 3.10
- [Text stored decomposed](cases/decomposed-text.md) — 3.16–3.18
- [3b. A page's first line put back (issue #87, 1.11.7)](cases/page-first-line.md)
- [3g. Enclosing brackets (issues #94, #96, #101, #189)](cases/angle-brackets.md)
- [EPUB description lists (issue #694)](cases/epub-descriptions.md)
- [Continue Reading an EPUB across an upgrade (issues #695 and #696)](cases/epub-upgrade.md)
- [EPUB footnote markers and note text (issue #267)](cases/epub-footnotes.md)
- [Skip EPUB tables (issue #308)](cases/epub-tables.md)
- [PDF footnote markers and note text (issue #268)](cases/pdf-footnotes.md)
- [Skip PDF tables (issue #307)](cases/pdf-tables.md)
- [Skip PDF and EPUB figures (issue #410)](cases/figures.md)
- [Replacements (issue #237)](cases/replacements.md)
  — local deadline for mixed lists (#548)
- [Automatic, scoped Text cleaning (issue #240)](cases/text-cleaning.md)
- [3j. A sentence across Zotero's paragraph break, read as one (issue #104, 1.12.8)](cases/paragraph-parts.md)
- [3k. Audio that arrives after its tab closed is dropped (issue #116, 1.12.11)](cases/late-audio.md)
- [4b. The volume (issue #62)](cases/volume.md)

## The highlight and following

- [Player layout shortcut (issues #122, #136)](cases/player-position-key.md)
- [Player menus, floating controls and speed steps (issue #118)](cases/player-controls.md)
- [Player follow in single and split views, including Reading Mode and playback starts (issues #117, #188, #285, #664, #697)](cases/player-following.md)
  — 10 (scrolling article, #517), 11 (Shift+R between sentences, #526),
  12 (natural advance, #664), 13 (playback starts, #697)
- [The docked bars lie over the document (issues #135, #137, #164)](cases/player-cover.md)
- [The Player's three dropdowns share the bar's width (issue #227)](cases/player-dropdown-widths.md)
- [Highlight while waiting for audio (issue #408)](cases/waiting-highlight.md)
  — 3 (return to a paused tab, #604)
- [The highlight and its colors](cases/highlight.md) — 3.5, 5.5,
  3.5.1–3.5.2 (EPUB markers, #493 and #494), 3.5.3 (new panes, #515),
  3.5.4 (repeated EPUB word, #575)
- [The Sentence and Word switches (issue #114, 1.12.11)](cases/highlight-levels.md)
- [A sentence holding a line break or an inline image keeps its highlight (issue #209)](cases/breaks-and-images.md)
- [A one-letter word in an EPUB and a snapshot's last block keep their highlight (issues #235, #236)](cases/one-letter-words-and-last-blocks.md)
- [3a. The whole sentence on screen (issue #83, 1.11.7)](cases/whole-sentence.md)
- [3c. The colors follow the first page (issue #88, 1.11.7)](cases/page-colors.md)
- [3d. Plugin-owned PDF following (issue #90, 1.12.1-beta3)](cases/pdf-follow.md)
- [3f. Auto-scroll modes and the reading line (issues #93, #155, #157)](cases/auto-scroll.md)
  — 3f.16 (resize, #516), 3f.17 (wide PDF lines, #518)
- [3i. Manual navigation while the sentence remains visible (issue #100)](cases/manual-follow.md)
- [Scrolling stays smooth while the player is open (issue #125, 1.13.1)](cases/scroll-performance.md)

## Keys

- [The player keys and the tab they reach](cases/player-keys.md) — 4.1–4.3, 4.5, 4.6
- [Start at the selected sentence (issue #105)](cases/selection-start.md)
- [Shift+Enter — go to reading position](cases/return-key.md) — 4.4
- [The shortcut recorder, keys outside the letters, a recording left armed (issues #210, #211)](cases/shortcut-recorder.md) — 4.8
- [Stop reading everywhere](cases/stop-key.md) — 4.9
- [Word highlight on / off](cases/word-highlight-key.md) — 4.10
- [Highlight and underline the sentence (issue #145, 1.15.1)](cases/annotate-keys.md)
  — 7 (during a gap and at completion, #620)

## Positions, sync and backup

- [Reading positions](cases/reading-positions.md) — 5.1–5.4, 5.8,
  including 5.3.1 (PDF glyph gaps, #431)
- [Reading position sync over WebDAV](cases/position-sync.md) — 6.1–6.5, 6.10–6.15, 6.27
- [The Positions File shared with OpenReader](cases/document-positions.md)
  — 1–18 (issues #126, #129, #138, #139, #207, #296),
  19 (update while paused, #486), 20 (late desktop Position, #487),
  21 (two open editions, #598), 22 (PDF capture and resume, #670)
- [A phone's position resolves to its quotation, not a similar or earlier copy](cases/shared-anchor-integrity.md) — 1–9 (issues #234 and #283)
- [A position written under another computer's library number is taken here](cases/position-library-numbers.md) — 1–3 (issue #187)
- [Settings backup](cases/settings-backup.md) — 3.21, 6.6–6.9, 6.21, 6.30–6.31
- [Settings sync over WebDAV](cases/settings-sync.md) — 3.19, 6.11–6.15, 6.17–6.19, 6.22, 6.25, 6.26, 6.28–6.29
- [Synced settings wait while a tab reads](cases/settings-sync-while-reading.md) — 1.16, 6.16
- [A synced provider that fails its check goes off here only](cases/settings-sync-provider-check.md) — 3.20, 6.20, 6.23, 6.24
- [The global speed travels](cases/global-speed.md) — 1–7 (issue #82)
- [A WebDAV reply that stalls, breaks or runs too large fails instead of hanging, and its connection is closed](cases/webdav-reply-bounds.md) — 1–8 (issue #169)
- [WebDAV folder controls and HTTP warning](cases/webdav-folder-switch.md)
  — 1–13 (#172–#175, #186, #269), 14 (Settings unload, #569)
- [A WebDAV folder that stops answering: the shutdown waits one bound, and the stopped build stays stopped](cases/webdav-shutdown.md) — 1–2 (issues #219, #220)

## The end of a pass

- [7. Errors and the end of a pass](cleanup.md)
- [8. What only a human can check](limitations.md)
- [9. Not covered, and why](limitations.md)
