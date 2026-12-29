| Script | Check | Expected | Params |
| --- | --- | --- | --- |
| hidden.js | Item 3 after shared offline setup issue 604, one baseline per format | Single target scroll, visible target and stable paused Position. Native controls after unhooking. | format pdf or epub |
| baseline.js | Before installation, private disposable snapshot | Empty readers, WebDAV quiet and off, volume 0 | none |
| setup.js | Isolate Kokoro and configure Word only | Only Local enabled, volume 0 | port |
| voice.js | Separate default voice and listing | local::af_fake listed | none |
| observe.js | Bind capture helpers after each install | ready | none |
| open.js | Fresh attachment and selected reader | Correct MIME and inactive manager within six seconds | format pdf, epub or html |
| snapshot.js | Verify HTML import before playback | Stored mode 1, identical bytes, snapshot view, 60 paragraphs | none |
| prime.js | Snapshot only, pause during first POST | local::af_fake paused at 0 | none |
| resume.js | Resume snapshot after first POST instead of seed.js | Clock advances, saved heading | none |
| seed.js | Seed Position, check clock | running twice and increasing | none |
| sequence.js | Selected sentence, word, gap, next wait, pause and close | Previous saved and stored until word, first word replaces sentence, next mark after gap, empty after close | index 12 PDF or 16 EPUB or HTML |
| failure.js | Inject HTTP 500, then Retry | Same mark until word, empty after close | failureIndex 5 PDF or 41 EPUB or HTML |
| split.js | Vertical split and paragraph Skip | A to P, first pane moves alone, M stays still | start 13 PDF or 121 EPUB |
| close.js | Close, erase and minimize after each fixture | No tabs or Position rows | none |
| restore.js | Restore named values and user flags, memory last | changed empty, no fixtures, volume and WebDAV restored | none |
| audit.js | Compare errors, check cleanup and restore debug storage | Only deliberate failure, no dead objects, baseline window and rows | none |

## Before you start

- Use only the assigned empty disposable profile and session helper. Run with _shared/run.js one, preserving state.wait408. Check the full result including any error field. Stop on a failed check.
- Use a scratch copy of engine/238-05 in .tmp/zotero-dev/408 as its working directory. Delay POST handling 3000 ms, then respond HTTP 500 if a file named fail exists there. Otherwise return silent audio. Use one-second clips for the numbered paragraph endings. Confirm af_fake in the immediate listing. Stop the server on exit.
- Verify installation, startup and WebDAV separately. Keep the host restored for geometry. Run failure before split to keep the target onscreen. Use fresh targets as identical text is cached across attachments. Rebind observe after reinstall.
- After closing every fixture restore the baseline snapshot including user flags, document voices, native voices, volume, WebDAV and memory last. Check errors and debug store against baseline and restore debug storage. Reset the runner after verification. For snapshots use run.start separately for prime, resume, sequence and failure, reading each completed result before continuing. Wait for the first POST to return before resume. Use snapshot.js after open.js and omit seed.js and split.js.

## Limits and run

2026-12-24, 1.17.9-beta3, #408, first pass last ran seed and split.
PDF and EPUB marks, Position, gap, pause, close, failure and split PASS. PDF uses overlay rectangles above the canvas. EPUB uses shadow SVG. Earlier probes hit cached text and stale diagnostics after reinstall. Final sequence and split revisions ran on EPUB, earlier variants on PDF. Snapshot open succeeded but seed transport failed and session identity could no longer be verified. That disposable instance was retired.

2026-12-24, same beta3, fresh disposable snapshot pass, all other scripts last executed here. PASS for stored HTML, sequence, pause, late close, failure, Retry and cleanup. Snapshot Dark Reader adjusts computed SVG colors. Compare the fill attribute, computed fill and path opacity separately. All 41 value and user-flag pairs matched. Only the induced 500 and no-audio errors were plugin errors.

[Verification table for #408](https://github.com/xujialiu/Zotero-OpenReader/issues/408#issuecomment-8031230899)

2026-12-29 beta4 Zotero 10.0.11, #604 item 3 NOT TESTABLE for physical placement. One target request each and pending cleared. Native smooth control stayed at 18 PDF and 29 EPUB. Instant control reached 4949 and 3658. Keep the incomplete probe in scratch. Results in [#604](https://github.com/xujialiu/Zotero-OpenReader/issues/604#issuecomment-8174333337).

2026-12-29 beta5 Zotero 11.0, #604 hidden.js PDF PASS. Restore the host and focus the nested view. At index 12, offset 18 to 4978.5. Smooth and instant controls both reached 4979. Use shared stop and keyed cleanup. Results in [#604](https://github.com/xujialiu/Zotero-OpenReader/issues/604#issuecomment-8174333337).
2026-12-29 beta5 Zotero 11.0, #604 hidden.js scrolled EPUB PASS. At index 117, offset 29.5 to 3688. Both native controls reached 3688. The selected view had focus on both formats.

2026-12-29 beta6 Zotero 10.0.11, #604 hidden.js. Placement PASS on both visible, selected views (window state 3). PDF 18 to 4948, EPUB 29 to 3657, stable after focus requests. Native smooth and instant reached 4949 and 3658 respectively. Actual refocus NOT TESTABLE. Host and nested document hasFocus stayed false, including after a separate PDF activation attempt. Results in [#604](https://github.com/xujialiu/Zotero-OpenReader/issues/604#issuecomment-8174333337).
