"""Build a one-chapter EPUB with table, layout and footnote examples (#308)."""
import sys
from pathlib import Path
from zipfile import ZipFile

template = Path(__file__).resolve().parents[1] / "anchor-integrity" / "anchor-integrity.epub"
chapter = """<html xmlns="http://www.w3.org/1999/xhtml"
    xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>EPUB tables</title></head><body>
<p>See Table 1 for the results.</p>
<p>Counts by city.</p>
<table>
<caption>Internal title.</caption>
<thead><tr><th>City</th><th>Count</th></tr></thead>
<tbody><tr><td>Paris</td><td><p>42</p></td></tr></tbody>
<tfoot><tr><td colspan="2">Internal note.</td></tr></tfoot>
</table>
<p>Only complete responses were counted.</p>
<p>Keep 1 then <a href="#n" epub:type="noteref">1</a> here.</p>
<table role="presentation"><tbody><tr><td>Layout text.</td></tr></tbody></table>
<aside id="n" epub:type="footnote"><p>Footnote detail.</p></aside>
<p>The comparison continues.</p>
<div role="table" style="display:table"><div role="row" style="display:table-row">
<div role="cell" style="display:table-cell">Styled text.</div></div></div>
<p>The final results follow.</p>
<table><tbody><tr><td>Final cell.</td></tr></tbody></table>
</body></html>"""

with ZipFile(template) as source, ZipFile(sys.argv[1], "w") as output:
    for entry in source.infolist():
        data = source.read(entry)
        if entry.filename == "OEBPS/chapter.xhtml":
            data = chapter.encode("utf-8")
        elif entry.filename in ("OEBPS/content.opf", "OEBPS/nav.xhtml"):
            data = data.replace(b"Anchor position integrity fixture", b"EPUB tables fixture")
            data = data.replace(b"zotero-openreader-anchor-integrity-234", b"openreader-epub-tables-308")
        output.writestr(entry, data)
