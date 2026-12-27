# Synthetic reader inputs

| Check | Files | Reference |
| --- | --- | --- |
| [#486 and #487](../../zotero-dev/scripts/document-positions/README.md) | `position-A.epub`, `position-B.epub`, `harvest.json` | Ten equal-length paragraph pairs. A8 and B8 share a location but differ in text. |
| [#431](../../zotero-dev/scripts/reading-positions/README.md) | `resume-gap.pdf` | Page 2, Segment 5, “We go.” The rounded center falls between words. |
| #439 | `prefetch-A.pdf`, `prefetch-B.pdf` | A's second sentence is “interleukin helps.” B starts with “IL helps.” |
| #517 | `snapshot-internal-scroller.html` | Scroll `#article` to `#p0`, `#p12` and `#p24`. |
| #493 and #494 | `compound.epub` | Compare linked and plain “The claim[1, 2] still holds.” and adjacent “[1][2]” markers. |

Run from the repository root with Python 3.6+ and its standard library.

```sh
python3 test/fixtures/reader-regressions/prepare.py
```

Use the printed directory as the runner's `inputs` for one case. The
[archive](inputs.zip) preserves the project's original synthetic files,
including PDF byte offsets. For script 38, merge the open edition's
`harvest.json` object (`A` or `B`) into params. Check all ten round trips.

For a standalone replacement, overwrite only `position-linked.epub`
with B while closed. Copy A back over it while closed to restore it.
The #487 kit creates its own linked copy in the runner's `tmpDir`.
Run `positions-teardown.js` even on failure to restore and remove that
copy. After cleanup, discard only the printed directory. Rerun the
command for pristine inputs. It never reuses a previous directory.
