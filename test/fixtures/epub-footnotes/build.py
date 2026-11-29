"""Build the offline EPUB for EPUB footnote switches (issue #267)."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_STORED, ZIP_DEFLATED

def chapter(title, body):
    return f'''<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>{title}</title></head><body>{body}</body></html>'''


files = {
    'mimetype': 'application/epub+zip',
    'META-INF/container.xml': '''<?xml version="1.0"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles>
<rootfile full-path="content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>''',
    'content.opf': '''<?xml version="1.0" encoding="utf-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="uid">ztts-issue-267</dc:identifier>
<dc:title>EPUB footnote fixture</dc:title><dc:language>en</dc:language>
<meta property="dcterms:modified">2026-11-29T00:00:00Z</meta></metadata>
<manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/>
<item id="notes" href="notes.xhtml" media-type="application/xhtml+xml"/>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/></manifest>
<spine><itemref idref="chapter"/><itemref idref="notes"/></spine></package>''',
    'chapter.xhtml': chapter('Main text', """<p>Keep 1 then <a epub:type="noteref" href="#f">1</a> here.</p>
<aside id="f" epub:type="footnote"><p>The footnote contains a detail.</p></aside>
<p>Continue with the main text.</p>
<p>Keep 2 then <a href="notes.xhtml#e">2</a> here.</p>
<p>Read x² and [7] as printed. Broken <a epub:type="noteref" href="absent.xhtml#e">9</a> stays.</p>
<p>Last passage with <a href="notes.xhtml#r">3</a> here.</p>"""),
    'notes.xhtml': chapter('Notes', """<aside epub:type="endnote" id="e"><p>The endnote supplies a source.</p></aside>
<p role="doc-footnote" id="r">The final note adds context.</p>"""),
    'nav.xhtml': '''<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head><title>Contents</title></head><body><nav epub:type="toc"><ol><li>
<a href="chapter.xhtml">EPUB footnote fixture</a></li></ol></nav></body></html>''',
}
with ZipFile(Path(__file__).with_name('epub-footnotes.epub'), 'w') as archive:
    for name, contents in files.items():
        entry = ZipInfo(name, (2026, 11, 29, 0, 0, 0))
        entry.compress_type = ZIP_STORED if name == 'mimetype' else ZIP_DEFLATED
        archive.writestr(entry, contents.encode('utf-8'))
