"""Build the figure boundary fixture from its XHTML chapter."""
from pathlib import Path
from sys import argv
from zipfile import ZipFile

here = Path(__file__).resolve().parent
template = here.parent / "anchor-integrity" / "anchor-integrity.epub"
with ZipFile(template) as src, ZipFile(argv[1], "w") as dest:
    for entry in src.infolist():
        data = src.read(entry)
        if entry.filename == "OEBPS/chapter.xhtml":
            data = (here / "chapter.xhtml").read_bytes()
        elif entry.filename in ("OEBPS/content.opf", "OEBPS/nav.xhtml"):
            data = data.replace(b"Anchor position integrity fixture", b"Figure boundaries")
            data = data.replace(b"zotero-openreader-anchor-integrity-234", b"openreader-figures-410")
            data = data.replace(b"</manifest>", b'<item id="chart" href="chart.svg" media-type="image/svg+xml"/></manifest>')
        dest.writestr(entry, data)
    dest.writestr("OEBPS/chart.svg", '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><path d="M0 4L4 0"/></svg>')
