"""Build the one-chapter EPUB for footnote labels and shared Positions (#282, #283)."""
import sys
from pathlib import Path
from zipfile import ZipFile

template = Path(__file__).resolve().parents[1] / "anchor-integrity" / "anchor-integrity.epub"
chapter = """<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Reading edges</title></head><body>
<p>Keep 1 then <a href="#n">1a</a> here.</p>
<p id="n" role="doc-footnote">Detail.</p>
<p>Keep <a href="#p">1a</a> in the main text.</p>
<p id="p">Main text.</p>
<p>Café. Cafe<em>&#x0301;.</em></p>
</body></html>"""

with ZipFile(template) as source, ZipFile(sys.argv[1], "w") as output:
    for entry in source.infolist():
        data = source.read(entry)
        if entry.filename == "OEBPS/chapter.xhtml":
            data = chapter.encode("utf-8")
        elif entry.filename in ("OEBPS/content.opf", "OEBPS/nav.xhtml"):
            data = data.replace(b"Anchor position integrity fixture", b"Reading edges fixture")
            data = data.replace(b"zotero-openreader-anchor-integrity-234", b"openreader-reading-edges-282-283")
        output.writestr(entry, data)
