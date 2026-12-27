[Checklist index](../README.md) · [Scripts](../scripts/reading-positions/README.md)

## Reading positions

The store, the close capture, the resume, Zotero's own copies and the
end of a document.

Items 5.1–5.4 and 5.8 of the checklist, under their original numbers.

### 5.1

1. **The store follows the reading.** `diagnostics.position()` while
   speaking → the fixture's `stored` a zero-area point at one decimal
   (`{"pageIndex":P,"rects":[[x,y,x,y]]}`, issue #14), moving with the
   sentence; `database.rows` up by one within ~10 s, `store.queued` 0,
   `lastError` null. The sampler reads Zotero's `savedPosition`, not the
   controller's `_position`, so a document that ran to its end keeps the
   last sentence read as its bookmark while Zotero has already rewound
   `_position` to the run's start (item 5.8).

   **Upgrade from preference storage (#22, 1.17.3).** In a disposable
   profile with WebDAV off, take the baseline on the previous build. Set
   a synthetic `readAloud.positions` preference after startup. Upgrade
   in place. Expect the synthetic preference to remain byte-identical,
   the store to open, and the SQLite row count to match baseline. A
   current SQLite position must survive the upgrade. Remove the fixture
   and restore the preference and row count.

### 5.2

2. **Close capture.** Popup closed, tab closed: `tabHooks`/`captureHooks`
   back to the baseline's (0 with no other tab open), the `trace`
   `tab.onClose fired` → `reader.uninit fired` →
   the notifier, the row kept with the sentence paused on. One close
   pokes the position transport once (issue #40, 1.10.4).

### 5.3

3. **Resume.** Reopen; `diagnostics.smartKey()` → `resume at the stored
   position`; Shift+Space → the `trace` line `resume item <id> target
   {…}`, speaking within ~3 s from the **start** of the sentence paused
   on, `_position` that segment.

### 5.4

4. **Zotero's own copies** (issue #39). Fixture-c playing, paused on
   page 1; `diagnostics.position()` → the fixture's `zoteroSaved` and
   `zoteroPersisted` both `{"kind":"pdf",…}` and `stored` the point (the
   two copies need not describe the same segment: the setting is written
   from the debounced view state and lags the in-memory copy by one).
   Move the view to page 8 — `view.navigate(Cu.cloneInto({ pageIndex: 7 },
   reader._iframeWindow))`; the bare object reads as empty over there —
   and, a second later (the 300 ms view-state debounce and the
   synced-setting write; measured null at 0.9 s), `position()` again →
   `zoteroPersisted` null, `zoteroSaved` unchanged (Zotero's in-memory
   copy stays until the tab closes), `stored` unchanged; cross-check
   `Zotero.Items.get(id).getAttachmentLastReadAloudPosition()` → null.
   (By the code, not measured: back within five pages the next view-state
   change rewrites the setting from the in-memory copy, `reader.js`
   84641-84647.) Close the tab, reopen: `smartKey()` still resumes at the
   stored position (item 5.3).

### 5.8

8. **The end of a document, and what a resume does** (2026-09-06, from
   a surprise in section 4; driven before item 5.7's reload). A fixture
   read to its last segment on a plugin voice: at `Complete` the manager
   stays `active` and goes `paused`, `_activeSegment` null (`reader.js`
   82687-82692), and the Engine's session rewinds its `position` to the
   run's start, not the document's (`reader.js` 39500, kept by the Engine
   since issue #133) — while `currentIndex` keeps the last segment (both in
   `diagnostics.engine()`). `smartKey()` then reports `togglePaused
   (resume…)`, and Shift+Space replays from the rewind target:
   `currentIndex` snaps to it within ~100 ms and the position walks forward one segment at a
   time (`reader.js` 84210-84228 → 82548-82557; no reposition anywhere),
   with no `[zotero-tts]` line — the plugin's stored-position restore
   runs only on an **idle** manager. The store still names the last
   sentence actually read (item 5.1), so a popup closed after a completed
   document and a Shift+Space later resume at the end, not at the run's
   start. Zotero's own behavior, not a fault.

### Local Position capture and import checks (issues #345, #346, #353)

The main session uses `test/read-aloud/position-session.test.ts`. A
delayed first Segment preserves the newer incoming target (#345). A
quick pause, a close, or a paused Skip between samples captures the
final sentence and calls the pause or stop sync hook (#346). The parser
drops unsafe desktop timestamps and marks an unsafe shared entry
unusable (#353). Item 5.2 records the installed reader's close hooks
and saved sentence.

### 5.3.1 — Resume across a gap in a PDF line (#431)

Use [baseline 0](../baseline.md) in a fresh READY profile with the
WebDAV folder off, volume zero and only a silent fixture voice. Use
`test/zotero-dev/scripts/prefetch-cache/fake-openai.mjs` on its
assigned loopback port. Set speed to 0.5×. No account or
external requests. The only document is a generated two-page PDF.

1. Use `build_pdf` and `page_stream` from a scratch copy of
   `test/fixtures/make_fixtures.py`. Put prose on page one. On page two
   try `[(We) -280 (go.)] TJ` in 11 pt Helvetica between paragraphs.
   Pause on that line. Record the actual Segment index N > 0, text and
   first source rectangle. Round its center to tenths as in 5.1. In the
   reader, `_sdt.mapper.sourceToSDTPosition` must miss this point, while
   the horizontal range ±4 PDF points maps inside N and only N has this
   center on the page. Clone inputs into the iframe. Adjust spacing if
   needed. Without a verified miss, report NOT TESTABLE.
2. Read `diagnostics.position()` by attachment. Expect one stored point
   on page index 1, different from the missed center, mapping wholly
   inside N. Close the Player and tab. After the queue drains, the
   SQLite `pos` for this key must equal that point. Reopen with no
   selection. Trace `_findReadAloudStartIndex` without changing its
   arguments. Use `hookStart` in `selection-start/06-pdf-selection.js`
   to record the first active Segment. Press Shift+Space once.
   Both indices must be N. Confirm the same text and
   `diagnostics.engine()` session `currentIndex` N at source start.
3. Close again. Seed only this attachment's `positions.pos` with the
   original missed point using the DB method in this kit's
   `00-baseline-and-seed-upgrade.js`. Reload the same XPI, verify startup,
   folder off and the missed point in `stored` on reopen. Repeat the key
   check. Expect N again. Do not replace the actual resume argument with
   a copy. Exact edges, valid centers and ambiguous misses are local in
   `test/read-aloud/{read-aloud-position,position-session}.test.ts`.

Remove hooks, finish [3.26](playback.md) and stop the stub. With the
folder off, remove the fixture tombstone, reload and check row, tombstone
and hook counts against baseline. Use the keyed cleanup in
`shared-anchor-integrity/60-cleanup-teardown.js`. Restore
the voice, speed and volume with all changed prefs and user flags,
memory last. Run [cleanup 7](../cleanup.md) even on failure.
