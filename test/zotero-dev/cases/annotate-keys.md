[Checklist index](../README.md) · [Scripts](../scripts/annotate-keys/README.md)

## Highlight and underline the sentence (issue #145, 1.15.1)

Zotero's own H and U annotate the sentence being read (reader.js
82110-82116). The plugin adds bindable keys for the same call:
`shortcuts.highlightSentence` (default `Shift+H`) and
`shortcuts.underlineSentence` (default `Shift+U`), taken only while a Read
Aloud session is open, playing or paused. The key runs
`manager.getSegmentToAnnotate()` and then
`reader._internalReader.addAnnotationFromReadAloudSegment(segment, type)`
(reader.js 84337), which creates the annotation at once and opens the
annotation popup; a second press while the popup is open retypes it
(`setReadAloudAnnotationType`, 84553).

Trusted presses through `nsITextInputProcessor` on the main chrome window;
`keydown()` = 1 means someone consumed the key. Fixture: any PDF with a
voice that plays (fixture A). The annotations the run creates are deleted
at the end; nothing else is touched.

1. **Defaults.** `extensions.zotero.zotero-tts.shortcuts.highlightSentence`
   reads `Shift+H` and `…underlineSentence` `Shift+U`; the settings pane's
   Keyboard shortcuts shows rows *Highlight sentence* and *Underline
   sentence* with those labels (`#ztts-key-highlightSentence`,
   `#ztts-key-underlineSentence`).
2. **Shift+H while playing.** Count the attachment's annotations
   (`Zotero.Items.get(id).getAnnotations()`), press Shift+H: `keydown()`
   1; within ~1 s one more annotation, `annotationType` `highlight`, its
   `annotationText` the text of the segment `getSegmentToAnnotate()`
   returned just before the press (the current sentence, or the previous
   one while under half and under 3 s into the current);
   `_internalReader._state.readAloudState.annotationPopup` non-null and
   naming that annotation (its `annotation.id` is the item's Zotero
   *key*, not the numeric id). Playback keeps going (`paused` false).
3. **Shift+U with the popup open.** The same annotation's type becomes
   `underline`; no new annotation.
4. **Shift+U while paused, popup closed** (close it first with Zotero's
   own `_internalReader.dismissReadAloudAnnotationPopup()`, reader.js
   84511, and skip to a segment without an annotation — one that has
   one reopens its popup instead). One more
   annotation, `annotationType` `underline`.
5. **No session.** With the player closed (`manager.active` false),
   Shift+H: `keydown()` 0 from the plugin (the key falls through), no new
   annotation.
6. **Cleanup.** Erase every annotation the run created
   (`item.eraseTx()`), close the popup, close the player if the run
   opened it.

### 7. Annotate the last sentence heard (#620)

Run [baseline 0](../baseline.md) with WebDAV off, a fresh `fixture-b.pdf`
and the [muted loopback voice](voice-catalog.md#retry-across-readers).
Use the trusted keys and item checks from kit steps 02 and 04. Skip
Settings. The annotation popup belongs to the reader. No system dialog
is needed. Require a running audio clock and no existing annotations.

1. Start at the penultimate sentence, confirming the actual first
   playing Segment and its text. At 1× use a six-second silent clip
   and a four-second pause between sentences. Pause after four seconds of
   playback and resume promptly. Press Shift+H during the gap, checking
   `diagnostics.engine()` for `session.inGap: true` at the press. Require
   one new highlight on that penultimate sentence.
2. Dismiss the reader popup. Let the last sentence play and finish
   naturally. Confirm the manager stays active and paused without an
   error, `session.currentIndex` is null and `session.position` has
   returned to the replay start. Press Shift+U. Require one new
   underline on the **last** sentence. Playback stays stopped.

For each press compare `annotationText` with the recorded Segment and
`annotationType` with the key. Match `annotationPopup.annotation.id`
to the new item's `key`. A returned Segment alone cannot prove Zotero
created the annotation. If the press missed its interval, report the
missing observation. Dismiss the popup, erase both fixture annotations
and complete [3.26](playback.md) and [cleanup 7](../cleanup.md), including
the pause preferences. Speed changes, bounded runs and exact targeting
remain local in `test/core/engine/session.test.ts`.
