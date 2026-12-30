"""Build an EPUB with text-step collisions for selection starts and Word Highlight."""
import sys
from pathlib import Path
from zipfile import ZipFile

template = Path(__file__).resolve().parents[1] / "anchor-integrity" / "anchor-integrity.epub"
chapter = """<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Selection starts</title></head><body>
<p id="short"><a id="index"></a>Alpha. Bravo.</p>
<p id="long"><a id="entry"></a>Begin here. Store <code>red</code> <em>ink</em>
with <em>paper</em> and <em>pens</em> in the drawer. Leave the desk tidy.
Fetch <code>blue</code> <em>ink</em> from the shelf.</p>
<p>Finish here.</p>
<div>
<h3>At the desk</h3>
<p id="practice"><a id="a"></a>
<a id="b"></a>
<a id="c"></a>
<a id="d"></a>
<a id="e"></a>
In practice writers keep spare paper and pens in the nearest drawer.
The label reads <em>supplies</em>
[<a href="#a">3</a>].</p>
<p>Take a sheet.</p>
<p>Choose a pen.</p>
<p>Write a note.</p>
<p>Return the pen.</p>
</div>
</body></html>"""

with ZipFile(template) as source, ZipFile(sys.argv[1], "w") as output:
    for entry in source.infolist():
        data = source.read(entry)
        if entry.filename == "OEBPS/chapter.xhtml":
            data = chapter.encode()
        elif entry.filename in ("OEBPS/content.opf", "OEBPS/nav.xhtml"):
            data = data.replace(b"Anchor position integrity fixture", b"Selection start fixture")
            data = data.replace(b"zotero-openreader-anchor-integrity-234", b"openreader-selection-662")
        output.writestr(entry, data)
