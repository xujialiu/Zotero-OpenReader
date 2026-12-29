[Checklist index](../README.md) · [Scripts](../scripts/replacements/README.md)

## Replacements (issue #237)

Text the voice says in place of a document's text: the document's rows,
then the global ones, each in order (ADR 0023); regular-expression rows
in a worker under a time limit (ADR 0024). Run the [baseline](../baseline.md),
then import `test/fixtures/replacements/replacements.epub` as a temporary
standalone attachment (regenerate it with its `build.py`). Use only this
fixture for playback; leave the user's tabs alone. Snapshot
`extensions.zotero.zotero-tts.readAloud.replacements`,
`…readAloud.globalReplacementsEnabled`,
`…readAloud.documentReplacementsEnabled`, every
`extensions.zotero.zotero-tts.documentReplacements.*`,
`…documentReplacementsChanged`, `…readAloud.defaultVoice` and Zotero's
`extensions.zotero.reader.readAloudVoices` before changes — a voice picked
on the fixture rewrites the last two — and restore them at the end. Use a free voice (Fish Audio's free model, or the
configured Kokoro-FastAPI); a Zotero voice only through a stubbed transport.

The window is modal: open it with `diagnostics.openReplacementsWindow(index)`
(no index: the global rows alone), which returns at once, then find it with
`Services.wm.getMostRecentWindow(null)` by its `id`,
`ztts-replacements-window`; a row's own dialog is
`ztts-replacement-row-window`. Click buttons with `doCommand()`; accept or
cancel a dialog with its `<dialog>`'s `acceptDialog()` / `cancelDialog()`.
Never click the tutorial link: it opens the system browser.

1. **The settings rows.** Reading has two checkboxes, both on by default.
   *Global replacements* has an *Edit…* button (`ztts-replacements-open`)
   and a `?`. *Document replacements* is on the next row with a `?` that
   mentions the Player. *Edit…* opens only the global rows, with no
   *Applies to* column. Start the remaining checks with both switches on.
2. **The Player's button.** With the Player as Top bar, then Bottom bar:
   `.replacements` is the element just before `.layout-menu` in
   `.controls`, with the bar's own 8 px gap between them (measured on
   1.16.17-beta: right 1157, left 1165). As Floating panel: `.replacements` is in the bottom row, at its
   left edge (its left within 10 px of `.player`'s left), while
   `.status-button` stays at the right. Its title is `Replacements`
   (`替换` in zh-CN). A click opens the window over the reader: intro
   *For “Replacement fixture” and for every document*, four columns, the
   fixture's rows above the global ones.
3. **Adding and refusing rows.** `+` opens the row dialog: Text, Read as,
   Match (Exact selected), Match case (checked), Applies to (This document)
   with three `?`. Refused at OK, with the dialog still open and its message
   shown: empty Text; regex `IL-(\d+` (syntax, message names the error);
   regex `a*` (matches nothing); the same Text, mode and case as a row
   already in that list. Match offers exactly Exact and Regular
   expression. Accepted rows land at the end of their list. A text selected in
   the document before the Player's click is the new row's Text.
4. **Saving.** OK in the window writes, for the rows below:
   `readAloud.replacements` (global rows, JSON) and
   `documentReplacements.user/<KEY>` = `{ rows, ts }` for the fixture, and
   increments `documentReplacementsChanged`. Cancel writes nothing.
   `diagnostics.replacements()` lists the fixture's reader with
   `rows`/`documentRows` matching.
5. **What the voice is given** — `diagnostics.replacementsPreview(text, index)`
   with document rows `IL-6` → `interleukin six` (Exact) and
   `anti IL-(\d+)` → `anti-interleukin $1` (Regex), and global rows
   `IL-(\d+)` → `interleukin $1` (Regex), `(\d+) ?mg\b` → `$1 milligrams`
   (Regex):

   | text | expected `speech` |
   | --- | --- |
   | `IL-6 levels rose after the second dose.` | `interleukin six levels rose after the second dose.` |
   | `IL-2 and IL-10 were measured as well.` | `interleukin 2 and interleukin 10 were measured as well.` |
   | `Anti IL-6 therapy was not given.` | `Anti interleukin six therapy was not given.` |
   | `The patients took 5mg of the drug [12].` | `The patients took 5 milligrams of the drug 12.` (brackets on) |
   | `抑制IL-6表达的药物。` | `抑制interleukin six表达的药物。` |

   `runner.workers` is 1 after them; `ms` under 50 each.
6. **The request and the highlight.** Reading the fixture with a
   word-timed voice: the request for sentence 2 carries
   `interleukin six levels rose …` (record the outgoing request, not a
   debug line); while *interleukin* and *six* are heard the word highlight
   covers `IL-6`. Re-reading sentence 2 is served from the cache; after an
   edit that changes it, a new request goes out.
7. **A slow pattern.** Add a global regex row `(a+)+$` → `x` and preview
   sentence 7 (`aaa…a!`): the answer comes within 1 s (519 ms on
   1.16.17-beta) with `timedOut` naming that row's index and `speech`
   unchanged; `runner.timeouts` and `runner.workers` each grow by at least
   1 (they count for the whole Zotero session, and an edit's own recheck
   of a held sentence runs the row again); a bridge call right after
   answers at once (Zotero not frozen). Reading sentence 7: the Player's `!` shows
   *The replacement “(a+)+$” took too long …*, and the window marks that
   row red.
8. **An edit while reading.** Playing sentence 2 before *levels*, change
   the `IL-6` row's Read as and click OK: `diagnostics.replacements()`
   shows `lastEdit.outcome` `handoff`, then `lastEdit.report.last.kind`
   `word` (or `sentence` for a voice without word timings) and the new
   speech text in `held` for sentence 2; only sentences whose text changed
   were requested again (count the requests). Paused, the same edit gives
   `handoff`, and Play reads the new text. An edit that changes no held
   sentence gives `none`.
9. **A Zotero voice.** With the native transport stubbed (no paid request),
   the Standard/Premium route receives a copied segment whose `text` is the
   replaced text, and its word ranges come back in the document's
   coordinates.
10. **Human checks.** The window and the row dialog look like Zotero's own
    dialogs in light and dark appearance, in English and Chinese; dragging a
    row shows where it lands and keeps it within its list; the `A→B` icon
    matches the Player's other icons.
11. **Cleanup.** Restore the snapshotted preferences, close and erase the
    fixture, remove its reading-position record, and compare the user's
    tabs and settings to the baseline.

12. **Complementary patterns (#271).** With Match case off, enter
    `\d+` and `\D+` as regular expressions. Both rows can be saved.
    Place one in each scope and confirm neither is marked as overridden.
13. **Field limit (#273).** At 4,000 ASCII letters in either field,
    save and reopen the row. At 4,001, the row editor stays open with
    the draft and a length message. An oversized row saved by a previous
    version remains editable and can be shortened.

14. **Japanese prolonged sound mark (#278).** The main session checks
    Exact matching in `test/core/replacements.test.ts`. The kit recorded
    `ユーザーID` → `ユーザー識別子`, `ユーザID` → `ユーザ識別子`, and
    unchanged `xID`.
15. **Halfwidth Japanese voicing marks (#281).** The same local suite
    checks `ﾀｸﾞID` → `ﾀｸﾞ識別子` and `ﾏｯﾌﾟID` → `ﾏｯﾌﾟ識別子`. The kit
    also recorded the fullwidth and Latin controls, `タグ識別子` and `xID`.
16. **Unicode Exact duplicates (#287).** With Match case off, add
    `İ` and `i̇` in one list. Both save. Across Document and Global
    replacements the global row stays available. Repeat with `Σ` and
    `ς`. Expect a duplicate in one list and an overridden row across
    lists. Restore both lists.
17. **Literal Regular expression spaces (#288).** Save Text `Fig\.`
    followed by a space, and Read as `Figure` followed by a space.
    Reopen the row and verify both terminal spaces. Preview
    `Fig. 2 and Fig.3` and expect `Figure 2 and Fig.3`. Restore the list.
18. **Independent switches (#309).** Save Global replacements `Dr` →
    `Doctor` and `St` → `Street`, and a Document replacement `Dr` →
    `Drive`. Preview `Dr St` on the fixture with each switch combination.
    Expect `Drive Street` with both on, `Doctor Street` with only Global
    replacements on, `Drive St` with only Document replacements on and
    `Dr St` with both off. Reopen the editor each time. Inactive rows
    remain editable and gray. A disabled document row leaves the enabled
    global row available. Turn both back on and confirm the initial
    reading returns. Repeat item 8 by toggling the relevant switch.
    Restore the switches, their user-value flags and both lists.

### Local edits during reading (issues #317, #325, #326, #359)

The main session uses `test/core/engine/reading-requests.test.ts`.
Reversing an edit during Handoff or resuming after a held request plays
only the current text. A span-only edit remaps the word without a second
request, and Play after a paused edit starts at the prepared word.

### Local editor and speech checks (issues #339, #366, #367, #373, #380)

The main session checks these assertions locally:

- `test/core/replacements.test.ts` covers regex syntax and Exact matches
  beside kana voicing marks and Han variation selectors.
  `test/read-aloud/replacements-worker.test.ts` checks empty matches.
- `test/read-aloud/replacement-runner.test.ts` bounds worker validation.
  `test/ui/replacements-dialog.test.ts` keeps the draft open on expiry
  and disables Edit and Remove when the last row is deleted.
- `test/index.test.ts` prefills the full selection across the 200-unit
  boundary. `test/read-aloud/voice-recovery.test.ts` classifies a short
  refusal using the text sent for speech.

### Local deadline for mixed lists (#548)

`test/read-aloud/replacement-runner.test.ts` uses a controlled clock.
Two 500 ms Exact phases cost none of the 250 ms pattern budget.
Pattern phases of 150 and 100 ms exhaust it together. After a timeout
a fresh worker runs the remaining Exact rows. Check the phase messages
in `test/read-aloud/replacements-worker.test.ts` and the matching rules in
`test/core/replacements.test.ts`. In the Node worker reproduction, put
`IL-(\d+)` → `interleukin $1` before and then after 600 case-sensitive
Exact rows (`AB-0` through `AB-599`). Expect `IL-6 concentrations recovered
in all mice.` to start with `interleukin 6` in both orders, with no
timeout. This check sets no wall-clock target for Gecko.
