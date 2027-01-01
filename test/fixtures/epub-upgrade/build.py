"""Write a deterministic EPUB for a retained tab or a saved Position (#695, #696).

Use a different --copy per attachment to keep local Positions independent.
Keep the newlines inside each dl. The old range can end in whitespace.
"""
import argparse
from pathlib import Path
from zipfile import ZipFile, ZipInfo


def chapter(body):
    return f"""<html xmlns="http://www.w3.org/1999/xhtml" lang="en" xml:lang="en">
<head><title>Field notes</title></head>
<body>
<h1>Field notes</h1>
{body}
</body></html>"""


def write_book(path, copy, long_book):
    # Repairing this earlier list changes the index of the later prose.
    log = ""
    if long_book:
        log = "\n".join(
            f"<p>On day {day} the crew checked the tide gauge at the west pier.</p>"
            for day in range(1, 145)
        )
    west = chapter(f"""<p>The west crew opened logbook {copy} before sunrise.</p>
<p>From the pier they could see three landmarks on the far shore.</p>
<dl>
<dt>Beacon</dt>
<dd><p>A white lamp marks the western shoal.</p></dd>
<dt>Harbor</dt>
<dd><p>The west basin shelters the fishing fleet.</p></dd>
<dt>Jetty</dt>
<dd><p>A stone wall leads out to the lamp.</p></dd>
</dl>
<p>The crew drew the western shore in blue ink.</p>
{log}""")

    east = chapter("""<p>At noon the survey boat crossed the bay.</p>
<p>The eastern shore looked different at high tide.</p>
<p id="approach">Mira unfolded the eastern chart. The ferry turned toward the cliffs. A red light flashed above the water. She marked four places on the chart.</p>
<dl id="east">
<dt>Harbor</dt>
<dd><p>The east basin holds the ferry overnight.</p></dd>
<dt>Channel</dt>
<dd><p>Two green buoys mark the deep water.</p></dd>
<dt>Beacon</dt>
<dd><p>A red lamp stands on the eastern cliff.</p></dd>
<dt>Landing</dt>
<dd><p>A wooden ramp connects the boat to the village.</p></dd>
</dl>
<p id="return">Mira handed the chart to the pilot.</p>
<p>The pilot explained the three stages of the tide.</p>
<dl id="tide">
<dt>Low water.</dt>
<dd><p>The mud flats lie exposed.</p></dd>
<dt>Slack water.</dt>
<dd><p>The current slows before it changes direction.</p></dd>
<dt>High water.</dt>
<dd><p>The sea reaches the top step.</p></dd>
</dl>
<p>The crew tied up beside the village at sunset.</p>""")

    template = Path(__file__).resolve().parents[1] / "anchor-integrity" / "anchor-integrity.epub"
    with ZipFile(template) as source, ZipFile(path, "x") as book:
        def put(name, text):
            # Stored entries and fixed timestamps keep the bytes reproducible.
            book.writestr(ZipInfo(name), text)

        put("mimetype", source.read("mimetype"))
        put("META-INF/container.xml", source.read("META-INF/container.xml"))
        edition = "long" if long_book else "short"
        put("OEBPS/content.opf", f"""<package xmlns="http://www.idpf.org/2007/opf"
    version="3.0" unique-identifier="bookid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bookid">openreader-epub-upgrade-{copy}-{edition}</dc:identifier>
<dc:title>Bay survey {copy} ({edition})</dc:title>
<dc:language>en</dc:language>
<meta property="dcterms:modified">2027-01-02T00:00:00Z</meta>
</metadata>
<manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
<item id="west" href="west.xhtml" media-type="application/xhtml+xml"/>
<item id="east" href="east.xhtml" media-type="application/xhtml+xml"/>
</manifest>
<spine><itemref idref="west"/><itemref idref="east"/></spine>
</package>""")
        put("OEBPS/nav.xhtml", """<html xmlns="http://www.w3.org/1999/xhtml"
    xmlns:epub="http://www.idpf.org/2007/ops" lang="en">
<head><title>Contents</title></head>
<body><nav epub:type="toc"><ol>
<li><a href="west.xhtml">West pier</a></li>
<li><a href="east.xhtml">East basin</a></li>
</ol></nav></body></html>""")
        put("OEBPS/west.xhtml", west)
        put("OEBPS/east.xhtml", east)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--copy", type=int, default=1, help="logbook number")
    parser.add_argument("--long", action="store_true", help="add 144 paragraphs for batched preparation")
    args = parser.parse_args()
    write_book(args.path, args.copy, args.long)
