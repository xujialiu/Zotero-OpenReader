"""Build the EPUB definition list and inline control for issue #694."""
import sys
from pathlib import Path
from zipfile import ZipFile

template = Path(__file__).resolve().parents[1] / "anchor-integrity" / "anchor-integrity.epub"
chapter = """<html xmlns="http://www.w3.org/1999/xhtml" lang="en">
<head><title>Definition list</title></head>
<body>
<p>Two terms follow.</p>
<dl>
<dt>Harbor</dt>
<dd><p>A<a data-type="indexterm" id="ix"/> sheltered place for boats.</p></dd>
<dt>Beacon</dt>
<dd><p>A light on the coast.</p><p>Ships can see it.</p></dd>
</dl>
<p>End of the list.</p>
</body></html>"""
if "--inline" in sys.argv:
    chapter = chapter.replace("<dd><p>", "<dd>").replace("</p><p>", " ").replace("</p></dd>", "</dd>")

with ZipFile(template) as source, ZipFile(sys.argv[1], "w") as output:
    for entry in source.infolist():
        data = source.read(entry)
        if entry.filename == "OEBPS/chapter.xhtml":
            data = chapter.encode("utf-8")
        elif entry.filename in ("OEBPS/content.opf", "OEBPS/nav.xhtml"):
            data = data.replace(b"Anchor position integrity fixture", b"Definition list")
            data = data.replace(b"zotero-openreader-anchor-integrity-234", b"openreader-descriptions-694")
        output.writestr(entry, data)
