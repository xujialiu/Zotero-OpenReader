"""Build a PDF with a broken marker, tagged note and late incoming link."""
from argparse import ArgumentParser
from pathlib import Path

parser = ArgumentParser(description=__doc__)
variant = parser.add_mutually_exclusive_group()
variant.add_argument('--ligature-output', type=Path, help='Write a variant with an fi ligature in the tagged note')
variant.add_argument('--trailing-output', type=Path, help='End with a two-sentence paragraph and a tagged note')
args = parser.parse_args()
ligature_output = args.ligature_output

objects = []


def obj(body):
    objects.append(body.encode("ascii"))
    return len(objects)


def contents(runs):
    lines = []
    for role, mcid, size, x, y, text in runs:
        line = f"BT /F1 {size} Tf 1 0 0 1 {x} {y} Tm ({text}) Tj ET"
        if role:
            line = f"/{role} << /MCID {mcid} >> BDC {line} EMC"
        lines.append(line)
    stream = "\n".join(lines)
    return obj(f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream")


def page(stream, extra=""):
    return obj(f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
               f"/Resources << /Font << /F1 3 0 R >> >> /Contents {stream} 0 R {extra} >>")


obj("<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /MarkInfo << /Marked true >> "
    "/StructTreeRoot 12 0 R /Names << /Dests << /Names [(Hfootnote.7) [7 0 R /XYZ 74 96 null]] >> >> >>")
pages = "7 0 R 9 0 R 5 0 R" if args.trailing_output else "5 0 R 7 0 R 9 0 R"
obj(f"<< /Type /Pages /Count 3 /Kids [{pages}] >>")
encoding = " /Encoding << /Type /Encoding /BaseEncoding /WinAnsiEncoding /Differences [64 /fi] >>" if ligature_output else ""
obj(f"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica{encoding} >>")
first = contents([
    ("P", 0, 12, 70, 690, "First claim"),
    ("Reference", 1, 8, 125, 695, "1"),
    ("P", 2, 12, 130, 690, " follows the regular number 1."),
    ("P", 3, 12, 70, 670, "First body sentence. Last body sentence." if args.trailing_output else "An ordinary line continues here."),
    ("Note", 4, 9, 70, 90, "A @nal note." if ligature_output else "1 Supporting note at the bottom."),
])
page(first, "/StructParents 0 /Annots [10 0 R]")
second = contents([
    (None, 0, 12, 70, 690, "Continue with the main text."),
    (None, 0, 12, 70, 670, "An ordinary paragraph follows the opening sentence."),
    (None, 0, 7, 70, 90, "7"),
    (None, 0, 9, 75, 86, "Supporting information for the later claim."),
])
page(second)
third = contents([
    (None, 0, 12, 70, 690, "Last claim"),
    (None, 0, 8, 124, 695, "7"),
    (None, 0, 12, 130, 690, " finishes the example."),
    (None, 0, 12, 70, 670, "Finish at this ordinary sentence."),
])
page(third, "/Annots [11 0 R]")
obj("<< /Type /Annot /Subtype /Link /Rect [125 693 129.5 703] /Border [0 0 0] /Dest (Hfootnote.missing) >>")
obj("<< /Type /Annot /Subtype /Link /Rect [124 693 129 703] /Border [0 0 0] /Dest (Hfootnote.7) >>")
obj("<< /Type /StructTreeRoot /K 13 0 R /ParentTree 17 0 R /ParentTreeNextKey 1 >>")
obj("<< /Type /StructElem /S /Document /P 12 0 R /K [14 0 R 16 0 R] >>")
obj("<< /Type /StructElem /S /P /Pg 5 0 R /P 13 0 R /K [0 15 0 R 2 3] >>")
obj("<< /Type /StructElem /S /Reference /Pg 5 0 R /P 14 0 R /K 1 >>")
obj("<< /Type /StructElem /S /Note /Pg 5 0 R /P 13 0 R /K 4 /ID (first-note) >>")
obj("<< /Nums [0 [14 0 R 15 0 R 14 0 R 14 0 R 16 0 R]] >>")

pdf = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\x00\n")
offsets = []
for number, body in enumerate(objects, 1):
    offsets.append(len(pdf))
    pdf.extend(f"{number} 0 obj\n".encode() + body + b"\nendobj\n")
xref = len(pdf)
count = len(objects) + 1
pdf.extend(f"xref\n0 {count}\n0000000000 65535 f \n".encode())
for offset in offsets:
    pdf.extend(f"{offset:010d} 00000 n \n".encode())
pdf.extend(f"trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode())
(ligature_output or args.trailing_output or Path(__file__).with_name("pdf-footnotes.pdf")).write_bytes(pdf)
