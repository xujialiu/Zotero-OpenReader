| Script | Check | Expected | Params |
|---|---|---|---|
| baseline.js | Before upgrade, snapshot isolated profile and close old pane | No readers, rows or document voices, folder off, volume 0 | none |
| setup.js | After install gate, import both attachments and configure silent server | Two keys, system off, loopback. Default voice is staged until voice.js | url, pdf, epub |
| open.js | Open selected attachment and restore window | Reader and manager within 6.5 s | format pdf then epub |
| voice.js | Set structured default before first Player | Listed compatible alloy, muted, folder off | none |
| play.js | Activate, sample engine twice and pause | running, fixture voice, 9 or 23 segments | url retained |
| record.js | Save unfiltered native positions, repeat for filtered lists | 9/5 PDF, 23/12 EPUB, 11 with tables | label pdfOff, pdfOn, epubOff, epubOn, tables or pdfBoth and index for source sample |
| save.js | Play caption briefly and pause | Stored point inside caption or Growth CFI | at 4 PDF or 3 EPUB |
| guard.js | Cancel then confirm change in pane | Paused survives, then closes. Other format unchanged | format |
| target.js | Resume saved caption with no selection, then record.js | PDF 2, EPUB 1 | entry saved, source pdfOff or epubOff, target 4 or 3 |
| pdf.js | Page overlay in PDF coordinates, sentence and paragraph skips, advance, close | Within 0.3 pt of source, 2→1→2 twice then 1→2 | none |
| target.js | Native PDF selection through view ranges | PDF 2 | entry selection, source pdfOff, target 4 |
| jump.js | Jump from 0 into note | PDF 2 | source pdfOff, target 5 |
| epub.js | Start from Gecko selection selector, then Jump into SVG text | Press Play then after. | none |
| bounds.js | Actual active range and shadow SVG | Same trailing node offsets 1 and 7, path covers text | none |
| advance.js | Skip back from code and advance | 7→5→6 | none |
| terminal.js | Jump to native final alt block without character CFI | Inactive, paused, silent | none |
| tables.js | Enable EPUB tables with Players closed | Both figures true, only EPUB tables true | none |
| switch.js | Close current popup and switch fixture | Selected tab matches fixture | format |
| vector-import.js | Import the generated synthetic vector PDF with PDF figures off | Third fixture registered for cleanup | vector (absolute PDF path) |
| vector-navigation.js | Play Figure 7 prose, Jump to one plotted label, measure the painted page overlay, advance across chart | Index 0 plays, Jump lands at 2, drawn rectangle within 0.5 pt of baseline, automatic 1→2 | vectorOff and vectorOn from record.js |
| cleanup.js | Close, erase, restore memory last | No items, voices, positions or mismatches | none |
| audit.js | Check errors, restore debug | 32 prefs equal incl flags, no plugin errors, minimized | none |

- Use the assigned disposable helper and shared runner one() only. Start with the case baseline,
  check list/install/list/startup and installed hash between baseline and setup.
  Requires empty isolated profile, WebDAV off and volume zero. Use the prefetch-cache
  fake-openai.mjs ephemeral HTTP loopback origin and absolute fixture paths.
- Run open through target for each format, voice once before first play. Check the listed ID.
  Close via internal reader toggleReadAloudPopup(false) after PDF Jump and EPUB saved start.
  After tables repeat target saved and record, switch to PDF and repeat both.
  Check reverse guards with PDF then EPUB, clearing EPUB tables while idle before EPUB restart.
  For item 5, turn PDF figures off while closing the PDF Player through guard.js.
  Generate the vector PDF with test/fixtures/figures/build_vector_pdf.py. Run vector-import,
  open (format vector), play and record (label vectorOff). Run guard (format pdf), target
  (entry selection, source vectorOff, target 2), record (label vectorOn), then vector-navigation.
  Minimize, clean up even on failure, stop server, read errors and reset runner.
- Limits: fake logs lengths only. No request body or listening comparison. The EPUB selection
  supplied the view selector directly because the popup selector was null. Native popup DOM
  presence is independent of the plugin Player. Inspect manager and Player diagnostics.
  Initial probes corrected engine readers lookup, tab lookup, guard popup field and audio readiness.
- 2026-12-24, #410, 1.17.9-beta5, Zotero 10.0.11. All scripts above executed.
  Baseline, live 1–4 and teardown PASS. The beta6 run below repeats these checks.
- 2026-12-24, #410, 1.17.9-beta6 on Zotero 10.0.11. All listed scripts executed.
  Live items 1–5 passed. Vector list 8→4, four chart segments omitted and four prose
  segments retained. The enabled pass drew the next passage within 0.23 PDF points.
  The fake recorded 123 silent requests across the run. Exact text stays in host coverage.
  All three fixture items and positions were removed. Zotero logged one missing-item
  message naming the erased vector attachment. No plugin errors or dead-object entries.

[Verification table for #410](https://github.com/xujialiu/Zotero-OpenReader/issues/410#issuecomment-8030738044)
