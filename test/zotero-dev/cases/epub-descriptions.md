[Checklist index](../README.md) · [Scripts](../scripts/epub-descriptions/README.md)

## EPUB description lists (issue #694)

Use the [baseline](../baseline.md) and [cleanup](../cleanup.md) in a
disposable Zotero with WebDAV off and a muted local voice. Generate
`terms.epub` with `python3 test/fixtures/epub-descriptions/build.py PATH`.
Run it again for `inline.epub` with `--inline`. Import only those two
fixtures. Allow fixture playback, navigation and Position records.
Verify the installed bundle and the EPUB worker in the XPI.

1. Open the list and inspect the installed reader's Document analysis.
   The native disk pack has the two terms together, without the three
   explanations. The reader has seven paragraphs in order, beginning
   with “Two terms follow.” and ending with “End of the list.” Check
   the attachment and native cache hashes before and after a repeated
   pack request. Both must remain unchanged.
2. Start muted Reading on the list with the local voice. Verify active
   Segments in order from “Harbor” through “A sheltered place for boats.”
   to “Beacon”, including an advancing Engine clock or source starts.
   Resolve the explanation's displayed range in the original view and
   compare the complete text. Also check that “A light on the coast.”
   and “Ships can see it.” each appear once in the reading list.
   Subjective voice quality is a human check.
3. Open the inline control. Its pack must match the native disk pack
   byte for byte. Close the fixture Players and readers, remove both
   fixtures and any associated records and restore preferences and
   user-value flags. Review errors and verify WebDAV restoration.

Local tests cover input limits, shared requests, changed files, worker
failure, timeout and shutdown. Do not interrupt the live document worker.
