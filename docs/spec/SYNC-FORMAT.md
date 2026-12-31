# The sync folder, file by file

The folder on the owner's own WebDAV server that Zotero-OpenReader and OpenReader
share. It used to be one plugin's private storage; since 2026-09-21 it is a
contract between two products, and this document is that contract. A change
to any file's shape ships in the same change as this document, and the next
session on either side reads this before it reads an implementation.

Glossary terms are OpenReader's (`CONTEXT.md` there): a **Document Id** is the
content-derived identity of a document; a **Reading Position** is a
**Locator** plus a **Text Anchor**; a **Stamp** is a wall-clock time plus the
**Device Name** that wrote it; the **Positions File** is `openreader-positions.json`.
One term is this document's own: a document is **Named** on a device once
that device has computed its Document Id — OpenReader names a document when
it is added to its Library, the plugin names an EPUB or PDF attachment when its
reader opens — and a device adopts items only for the documents it has named.

## 1. Who writes what

| File | Written by | Read by | Format string | Version |
| --- | --- | --- | --- | --- |
| `zotero-tts-settings_<machine>.json` | the plugin, one per machine | the plugin | `zotero-tts-settings` | 1 |
| `zotero-tts-shared-settings.json` | the plugin, every machine | the plugin | `zotero-tts-shared-settings` | 1 |
| `zotero-openreader-positions.json` (formerly `zotero-tts-positions.json`) | Zotero plugin | Zotero plugin | `zotero-tts-positions` | 1 |
| `openreader-positions.json` (formerly `xujialiu-positions.json`) | Zotero plugin and OpenReader | both | `xujialiu-positions` | 1 |

### Position filenames during the transition

Each row is a separate format. The compatibility builds (plugin 1.17.3
and OpenReader 1.0.8 onward, until retirement) read both names and write
the merged data to each differing copy. OpenReader reads only the shared
pair. With equal timestamps the local item wins, then the item under the
new name. Otherwise the newest position for each document wins. Merging
preserves timestamps and applies desktop attachment tombstones as usual.

For retirement, Zotero-OpenReader writes only the new names (#263). On
the first sync for each WebDAV folder and account, it still reads and
merges both names for each format, even if the new file already exists
or the user skipped the compatibility release. HTTP 404 counts as a
missing file. Any other read failure or a newer format prevents that
format's write and leaves its migration pending. Malformed data follows
section 2.2. The plugin records completion for each format locally after
any required upload succeeds. An interrupted sync reads both names again
on retry. After completion, that profile reads only the new names.

The old files stay on the server. Update all devices that share reading
positions. Once no compatibility build is syncing both names in a
folder, new positions from a device using only an old name stop reaching
upgraded devices after their final merge. Previously exported desktop
position files can still be imported. OpenReader tracks its retirement
in xujialiu/OpenReader#379.

## 2. Rules every shared file follows

### 2.1 Version policy

Every file carries an integer `version` at its top level.

- A reader that meets a `version` **higher** than it knows **leaves the file
  alone**: it does not read it, does not write it, does not delete it, and
  tells the owner that this build is too old to sync that file.
- A reader that meets a `version` **lower** than it knows reads it by that
  version's rules.
- **Within a version nothing may be added.** Not a top-level key, not a field
  on an item. The positions files are serialised canonically to a fixed field
  set, so an older writer strips any field it does not know on its next
  merge-and-upload, for every machine, with nothing reported. New information
  is a new file or a new version.
- **A version bump costs every installed copy of the other product** its
  sync of that file until its owner updates. Prefer a new file.

`zotero-tts-settings_<machine>.json` is the exception on the record: its
parser never reads `version` and collects unknown keys into `ignored`. That
was harmless while one product wrote it and it is not a shared file, so it
stays; a shared file follows the rule above.

### 2.2 Malformed files

A file that is not valid JSON, whose `format` is not the expected string, or
whose top-level shape is missing (`items` not an array for the positions
files) is **treated as absent**: the reader proceeds as if the server held no
file, and its next upload replaces it. This is safe because every device holds
its own items locally, so an overwrite loses at most the items of a device that
has not synced since, and that device's next sync puts them back.

The two positions files follow section 2.1 as soon as the reader
recognizes a higher `version`, before it checks the version-specific
shape.

### 2.3 Canonical serialisation

Two writers holding the same content must produce the same bytes, because the
transport compares text to decide whether an upload is needed at all.

- UTF-8, no byte-order mark, no trailing newline.
- `JSON.stringify` with no indentation and no spaces.
- Keys in the order this document lists them, at every level. A key this
  document does not list is not written, at any level (2.1), and a field or
  key an item lacks is not written either, never as `null`.
- Items sorted as each file's section says.
- Integers written as integers; no `-0`, no exponent.

Every item takes this one form, whether the writer can use it or carries it
through (2.5), so a file a third writer or a hand edit left is written back
alike by every writer (issue #139). Keys kept in the order each was parsed
would bind every implementation to a JSON parser that keeps key order.

### 2.4 Concurrency

Every sync is **download, merge, conditional upload**. There is no ETag or
`If-Match`; two devices uploading at once lose one write, and the next sync of
the loser puts its items back because the local store is the truth. A sync is
event-driven, single-flight (one running and at most one queued), and a
failure is reported once per retry window and retried at the next moment.

### 2.5 What a reader carries through

A reader re-emits every item it merged, including items it cannot use: an
item whose `format` it does not implement, or whose fields it could not
validate, is carried through and is never adopted. It is written in the form
of 2.3 like any other item, every field's value exactly as parsed — a value of
the wrong type, and an `anchor` or `stamp` that is not an object, included —
and a field it lacks stays absent: an item without `publicationId` is not
usable (6.2), and one written back with `null` would be. The one item a reader
drops is one whose `id` is not a string, because nothing can key it; the empty
string is a string, and its item is carried. That drop is reported, not
silent.

## 3. `zotero-tts-settings_<machine>.json`

One complete settings snapshot per machine, written for that machine alone,
never merged: restoring one replaces settings rather than combining them.
`<machine>` is the plugin's machine id (`src/core/machine-id.ts`), a
filename-safe name derived from the hostname and renamable in the pane. Not
read by OpenReader. Shape: `src/core/settings-backup.ts`.

## 4. `zotero-tts-shared-settings.json`

The settings every machine agrees on, merged setting by setting: one item per
setting, `{ key, value, ts, by }`, last writer wins per key by `ts`. Not read
by OpenReader in this version; a later version of this document may open it
to OpenReader under a new file rather than by adding to this one. Shape and
merge: `src/core/settings-sync.ts`.

## 5. `zotero-openreader-positions.json`

The plugin's own reading positions, keyed by Zotero's coordinates.

```json
{"format":"zotero-tts-positions","version":1,"items":[{"lib":1,"key":"ABCD1234","pos":{},"ts":1758470000000}]}
```

- `lib`: the attachment's `libraryID`, meaningful only inside one Zotero
  profile. `key`: the item key. `pos`: Zotero's `sourcePosition`, opaque, in
  Zotero's own dialect and kept whole (`{pageIndex, rects}` for PDF,
  `{type: "FragmentSelector", conformsTo, value: <cfi>}` for EPUB,
  `{value: <selector>}` for snapshots). Zotero's EPUB mapper resolves nothing
  from a position without that `type` (measured 2026-09-24, issue #138). `ts`:
  milliseconds since the epoch.
- Exactly these four fields; the serialiser strips anything else.
- Items sorted by `lib` ascending, then `key` ascending.
- Merged per `lib/key`, newest `ts` wins, an equal `ts` keeps the reader's own
  item. Removal only through the plugin's local tombstones for permanently
  deleted attachments (issue #51); tombstones never travel.
- `lib` stays the writer's number. A group library is numbered on each
  computer when that install first meets it, so one group can be 2 on one
  computer and 3 on another (issue #187). A reader whose own library `lib`
  holds no item `key` looks for `key` in its own user library and group
  libraries, never a feed; when exactly one holds it, the reader takes the
  item under its own number for that library, and none or several leave the
  item untaken. The file keeps the item as written, and the reader's own copy
  goes up under its own number with the same `ts`, so a group numbered
  differently on two computers holds one item per numbering, each kept
  current by the computers that use it.

The attachment-based format remains the desktop carrier for all three
document types. Manual export suggests the new filename. Import accepts
both generations of exports by their contents.

## 6. `openreader-positions.json` — the Positions File

Every device's reading positions, keyed by Document Id, written by the plugin
and by OpenReader alike. It exists because the plugin's file names a document
by `{lib, key}`, which a phone cannot produce, and cannot carry a text anchor
without a version bump (issue #126).

### 6.1 Shape

```json
{"format":"xujialiu-positions","version":1,"items":[{"id":"sha256:5c3d4aee…","format":"epub","publicationId":null,"locator":"epubcfi(/6/34!/4/2/4/2/4)","anchor":{"exact":"铁柱坐在村内的小路边，望着远处的群山。","prefix":"","suffix":""},"stamp":{"at":1758470000000,"device":"iPhone-3f9a2c1b"}}]}
```

Top level: `format`, `version`, `items`, in that order. Items sorted by `id`
ascending, compared by UTF-16 code unit (ids are ASCII, so this is byte
order). One item per `id`.

### 6.2 Fields of an item

| Field | Type | Meaning |
| --- | --- | --- |
| `id` | string | The Document Id: `sha256:` and 64 lowercase hex digits (section 6.3). The merge key. |
| `format` | string | The document format the locator is written for. `epub` and `openreader-pdf-v1` (6.10) are shared. The bare strings `pdf` and `snapshot` remain reserved. A reader carries an unknown format through (section 2.5). |
| `publicationId` | string or null | Reserved for the document's own declared identifier (an EPUB's `dc:identifier`). Both writers write `null` in this version. Never a key; never used to match. |
| `locator` | string | Where the position points, in the format's own dialect (section 6.4). Never trusted alone. |
| `anchor` | object | The Text Anchor: `exact`, `prefix`, `suffix`, in that order, all strings (section 6.5). |
| `stamp` | object | `at` (integer, milliseconds since the epoch) then `device` (string, 1–64 characters) (section 6.6). |

An item is **usable** by a reader when its `format` is one the reader
implements and every field validates: `id` matches the pattern,
`publicationId` is a string or `null`, `locator` is a non-empty string,
`anchor.exact` is a non-empty string, `anchor.prefix` and `anchor.suffix` are
strings, `stamp.at` is a finite integer and `stamp.device` a non-empty string.
PDF items also require the checks in 6.10. Anything else is carried through
and never adopted. An EPUB locator outside the grammar of 6.4 is usable,
because a reader verifies every locator by its anchor (6.5).

### 6.3 The Document Id, for `epub`

The rule is OpenReader's ADR 0004 (`src/core/document/identity.ts` and
`zip.ts` there), copied into the plugin rather than reimplemented. Stated in
full so that a second implementation produces the same bytes:

1. The archive's **central directory** is read: find the end-of-central-
   directory record by scanning the last 22 + 65,535 bytes for its signature,
   take the directory's offset and size from it, and read exactly that range.
   The whole file is never digested.
2. For each central-directory entry, one line: the member's **name as its raw
   bytes** (not decoded), a NUL byte, the CRC-32 of the member's uncompressed
   bytes as an unsigned **decimal** number in ASCII, a NUL byte, the
   uncompressed size as a decimal number in ASCII, a line feed.
3. Lines sorted by the name's bytes as unsigned values with a shorter prefix
   first, then by CRC-32, then by uncompressed size, so the order is total even
   when an archive holds two members of one name.
4. The digest input is the ASCII line `epub-zip-v1` and a line feed, followed by
   the sorted lines. The id is `sha256:` plus the lowercase hex SHA-256 of that
   input.

The implementation **refuses** rather than falling back to any other rule,
because a document with two possible ids is not identified: no end record;
ZIP64 (an end-of-central-directory-64 locator, or a member whose uncompressed
size is `0xffffffff`); a split archive; a directory that does not end where the
end record begins; a member count that does not match the records; a NUL byte
in a member name; a read that returns fewer bytes than asked for.

Measured (ADR 0004): 220,092 bytes read and 94,876 digested of a
34,453,009-byte novel; the same book repacked at two other compression levels
has the same id.

### 6.4 The locator, for `epub`

An **element CFI naming the Block the sentence is in**: the spine step, `!`,
then even element steps down to a paragraph-level element, and nothing else.

```
epubcfi(/6/34!/4/2/4/2/4)
```

Grammar: `epubcfi(` `/6/` even integer `!` (`/` even integer)+ `)`. No `[id]`
assertions, no text step (odd integer), no character offset (`:`), no range
(`,`), no temporal or spatial part. The grammar binds a writer. A reader does
not refuse an item whose locator is outside it (6.2): it resolves what it can
of the locator, and the anchor decides.

- The plugin writes the SDT block's `anchor.selectorMap` path, assertions
  stripped, of the block the active segment belongs to. Never a text-node
  path: Zotero numbers text steps by the spec (`1 + 2 × elements before`) and
  upstream epub.js counts text nodes, so a text-node path resolved to the
  right node in 81 of 430 cases measured on 2026-09-21.
- OpenReader writes `cfiFromNode(blockElement)` with every `[...]` assertion
  removed. A true assertion resolves identically in Zotero; a wrong one makes
  Zotero's DOM resolver answer null; stripping is the one spelling both sides
  produce.
- A reader resolves the locator to an element or block, then **verifies it by
  the anchor** (section 6.5). It never starts reading from a bare locator: in
  Zotero an element CFI naming a paragraph starts at that paragraph's first
  sentence, one naming a container starts at the section's first sentence,
  and a locator that names the wrong block does so silently. Measured on
  2026-09-21 (OpenReader `notes/NOTES_2026-09-21.md`, 17:11): 121,376 of
  121,376 paragraph and heading blocks in two `.xhtml` books resolved to the
  identical block on both sides, and a `.html` member with self-closing tags
  put a whole chapter one paragraph off on the OpenReader side. The anchor is
  what covers the second case.

### 6.5 The EPUB text anchor

`exact` is the sentence speech stopped on, as the writer's own segmenter
delimited it, in Unicode **NFC**. Zotero's segment text is also
whitespace-collapsed and trimmed; OpenReader's is a verbatim slice of the
block's text. The two writers therefore agree on characters and may differ on
whitespace, which is why a reader matches in three steps and stops at the
first that finds anything: the same characters (all occurrences of the stored,
NFC and NFD spellings against the text as it is); the same words in the same order,
compared on NFKC-folded tokens; then words aligned with a longest common
subsequence, accepted only above a fraction of the anchor's words found. The
reference implementation is OpenReader's `src/core/document/anchor.ts`; the
aligner is `core/align.ts` in both products.

A writer that knows the paragraph but not the sentence in it — the plugin
deriving an item from a position it held before this file existed, whose text
step Zotero's own mapper cannot place — may quote the whole paragraph as
`exact`. A reader resolves such an item to the **start** of the matched text,
which is the paragraph's first sentence; it does not guess a sentence inside it.

`prefix` and `suffix` are up to 32 UTF-16 code units of the **same block's**
text immediately before and after `exact`, NFC, empty at the block's edges.
They never invent a quotation match. They attest legitimate adjacency when
an edge touches another letter, mark or number (including scripts without
spaces), and rank places that match `exact` equally well. A rejected
substring cannot be rescued by approximate alignment; an unpunctuated
whole-block heading must retain all its words. A reader considers every
occurrence, not only an initial set. Two places matching equally well after
ranking are **refused**, including two occurrences inside the locator's own
block, rather than picking the first. These checks preserve offsets into
the original text; they do not change the file's fields or context length.

Resolution order for a reader: the locator's block first; if the block does
not resolve or the anchor is not found in it, every block of the document in
reading order; a match in another block is a *recovered* position and the
reader may write the corrected locator back; no match, or a tie, is
*unresolved* and the reader says so and does not guess.

### 6.6 The stamp

`at` is milliseconds since the epoch, an integer. A writer recording a new
position for a document sets `at = max(now, previous.at + 1)` so a device with
a slow clock still outranks the item it adopted the moment it reads on. `device`
is the Device Name: the plugin's machine id; on a phone a name made once from
the device kind and eight random characters (`iPhone-3f9a2c1b`). It is
attribution only; the merge never compares it.

### 6.7 Merge and lifecycle

- Union by `id`. Between two items with one `id`, the greater `stamp.at` wins;
  equal stamps keep the reader's own item, so merging a file into itself
  changes nothing. A stamp takes part only when it validates (6.2: `at` an
  integer, `device` a non-empty string): an item whose stamp does not loses to
  every item whose stamp does, and of two such the reader's own is kept.
- **Nothing removes an item.** A permanently deleted Zotero attachment, a book
  removed from a phone's shelf, a machine that is gone: the item stays, because
  the document may exist on another device and its place is the whole point.
  An item costs a few hundred bytes.
- A writer emits an item only for a document that has a position. A document
  with no position contributes nothing and cannot beat an item that has one.
- Items for documents a device does not hold are carried through untouched.

### 6.8 When each product syncs (informative)

The plugin: startup, a reader opening, a tab closing, shutdown, a permanent
deletion, the pane opening, a manual import, Read Aloud pausing or the player
closing (at once from 1.16.3; from 1.13.2 until then, ten quiet seconds
after), and once before a resume (bounded at two seconds). A pause is seen
within half a second, so the file holds the desktop's sentence one GET and
one PUT later. OpenReader: launch, return to foreground, opening a
book, adding a book, pause or stop (at once), leaving the reader, entering the
background, and once before Play while paused (bounded at two seconds); never
on a timer while reading.

### 6.9 What each product adopts (informative)

The plugin adopts an item for an attachment it has named when the item's
stamp is newer than the item it already holds for that document, and keeps it
beside its native row. It names an EPUB or PDF when its reader opens, and
once more before a resume when the open's naming has not landed, so a book
read on a phone alone resumes at the phone's place on a computer that never
read it (plugin 1.14.2, issue #129; before that only a sentence read there, a
row from before this file or the upgrade's backfill named one, and such a
book started from the top). Whether the adopted item beats this machine's own
native row is decided **at resume** (Shift+Space, or the player's play on a
paused session), by comparing the item's stamp with the row's own time; the
native position is built only then, in the open document, by resolving the
anchor (section 6.5); a resolution that fails falls back to the machine's own
last native position and says so. An EPUB row newer than the item the plugin
holds for its document — one from before this file existed, one brought from
another computer through the desktop file, one whose last sentences
gave the plugin no item to write — gets its item when the document is next
opened, stamped with the row's own time, and only if that time is still newer
than the item held when it is written: an item adopted meanwhile, as the
open's own sync may adopt one, stands (plugin 1.14.4, issue #138). OpenReader
adopts an item for a Library entry when the item's stamp
is newer than the entry's position stamp or the entry has no position; while
the book is open and paused the highlight moves to the adopted sentence; while
playing nothing moves.

### 6.10 PDF Positions

Both products use the existing six fields with `format` equal to
`openreader-pdf-v1` and `publicationId` equal to null. The Document Id is
`sha256:` followed by 64 lowercase hex digits. Digest the UTF-8 bytes of
`openreader-pdf-v1`, a single LF byte, then every byte of the original
PDF in order with SHA-256. No filename, library metadata, extracted text
or rendered page contributes. A changed export has a different Id.

For the 2,541 original bytes in `test/fixtures/fixture-a.pdf`, the Id is
`sha256:6c389f205d9c915929973615340896daf50856b1810c958f820fd891c3eecb67`.

| Locator | Writer | Meaning |
| --- | --- | --- |
| `pdf:page:P` | Either | Physical page of the quotation's first character |
| `pdf:1:P:start` | OpenReader | Opening page and PDFKit source offset of the Block |
| `pdf:sdt:P:block` | OpenReader | Opening page and OpenReader layout Block index |

All numbers are zero-based unsigned decimal safe integers in canonical
form. Zero is `0`. Other numbers begin with a nonzero digit. Pages count
from the beginning of the file, including covers. Printed labels and the
last page browsed have no role. Both readers accept all three forms.
Unknown Locators are carried through under 2.5. Older builds can carry
an item without being able to resume it.

The Text Anchor quotes the complete source sentence or reading unit in
NFC, with up to 32 UTF-16 code units immediately before and after it.
Drop a half surrogate at an outer cut. A quotation can continue across
a page or a local sentence boundary. Compare characters or all the
consecutive words, checking token boundaries. The approximate EPUB
alignment in 6.5 is unavailable for PDFs.

Verify the physical page and rank all matching occurrences by context.
An OpenReader Block can continue onto a later page, so its opening
page can precede the quotation. Require evidence of that continuation.
The last number in a Block Locator has no meaning as a Zotero offset.
A tie, an omitted passage or incomplete text leaves the Position
unresolved. Check for competing occurrences before excluding a skipped
passage. Report the miss and preserve the local place. Never guess a
different occurrence or advance to the next paragraph.

On Play, begin at the start of the local Segment or Utterance containing
the first matched character. A few words may repeat. The comparison and
Stamp rules in 6.6–6.9 still apply. An unchanged resume or fallback
does not stamp a new shared Position. While playing, a download alone
does not move the listener. A desktop PDF point remains usable under
section 5. Opening a PDF never exports a quotation from an old point.
Only an actual reading can supply a new shared PDF Position.

## 7. Change log

- **2026-09-21** — first version. Adds section 6 and the naming rule; records
  the retirement condition of `zotero-tts-positions.json`. Plugin 1.13.2,
  OpenReader unreleased. Same day, after implementation: 6.5 allows a
  paragraph-long quotation for an item derived from an older native row; 6.9
  states when the plugin compares an adopted item with its native row.
- **2026-09-22** — the glossary gains *Named*, and 6.9 says when the plugin
  names an attachment: when its reader opens, not only once it has been read
  there (plugin 1.14.2, issue #129). No change to any file's shape.
- **2026-09-24** — 6.9 names every native row the plugin derives an item from
  and says the item is written only when the row's time is still newer than
  the item held at the write (plugin 1.14.4, issue #138); section 5 gives an
  EPUB `pos` whole, with the `type` Zotero's mapper requires. No change to any
  file's shape.
- **2026-09-24** — every item takes one form, usable or carried (issue #139):
  2.3 and 2.5 write a carried item canonically, its values as parsed, a field
  it lacks left out rather than written as `null`, a key this document does
  not list dropped at every level; an item whose `id` is the empty string is
  carried, not dropped. 6.2 lists the `publicationId` check both products
  made and says a locator outside the grammar of 6.4 is usable; 6.7 says an
  item whose stamp does not validate loses the merge. Plugin 1.14.4,
  OpenReader's next build. No change to any file's shape.
- **2026-09-30** — 6.8: the plugin syncs at once when Read Aloud pauses or
  the player closes, as OpenReader does, instead of ten quiet seconds after
  (plugin 1.16.3, issue #161): a phone picked up within those ten seconds
  read the file before the desktop's sentence reached it, and reading on
  there stamped the older place newer. No change to any file's shape.
- **2026-10-18** — section 5: a reader that finds no item `key` in its own
  library `lib` matches `key` in its own user and group libraries and takes
  the item under its own number for that library (plugin 1.16.12, issue
  #187): a group library is numbered per computer, and a position read in a
  group never reached a computer that numbered it differently. No change to
  any file's shape.

- **2026-11-22** — section 1 defines the two-step filename transition. Both
  position formats, their version numbers and their merge keys stay in use.
- **2026-12-02** — Zotero-OpenReader #263 completes the filename transition
  on the desktop with a final merge per folder. Both wire formats and the
  desktop import format stay in use.
- **2026-12-31** — section 6.10 defines cross-product PDF Positions
  (#670, xujialiu/OpenReader#1126). Both file versions stay at 1.
