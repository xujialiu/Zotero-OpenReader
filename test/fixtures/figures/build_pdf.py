"""Build a chart with selectable labels, a detached caption and note, and OCR prose."""
from pathlib import Path
from sys import argv
import zlib


def text(x, y, value, size=12):
    return f"BT /F1 {size} Tf 1 0 0 1 {x} {y} Tm ({value}) Tj ET"


def stream(data, attributes=""):
    return f"<< /Length {len(data)} {attributes} >>\nstream\n".encode() + data + b"\nendstream"


def page(contents):
    return (f"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 4 0 R >> /XObject << /Im1 6 0 R >> >> /Contents {contents} 0 R >>")


first = "\n".join([
    text(48, 703, "As Figure 2A shows, the treated group recovered faster."),
    text(48, 685, "We measured the signal at three times during recovery."),
    "q 300 0 0 145 105 490 cm /Im1 Do Q", text(110, 620, "A", 11),
    text(260, 620, "B", 11), text(207, 495, "Time", 9),
    text(50, 463, "Figure 2. Response to treatment over time.", 10),
    text(50, 446, "Note: Bars indicate standard error.", 9),
    text(42, 391, "The second measurement confirmed the original result."),
])
second = "\n".join([
    "q 612 0 0 792 0 0 cm /Im1 Do Q",
    text(55, 590, "This scanned page preserves the words of the report."),
    text(55, 570, "The final paragraph explains the method in detail."),
])
pixels = bytes(60 if 12 < x < 25 or 65 < x < 75 else 235 for y in range(80) for x in range(150))
objects = [
    "<< /Type /Catalog /Pages 2 0 R /Lang (en-US) >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 7 0 R] >>", page(5),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>", stream(first.encode()),
    stream(zlib.compress(pixels), "/Type /XObject /Subtype /Image /Width 150 /Height 80 "
           "/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode"),
    page(8), stream(second.encode()),
]
data = bytearray(b"%PDF-1.7\n")
offsets = [0]
for index, obj in enumerate(objects, 1):
    offsets.append(len(data))
    data.extend(f"{index} 0 obj\n".encode() + (obj.encode() if isinstance(obj, str) else obj) + b"\nendobj\n")
start = len(data)
data.extend(f"xref\n0 {len(offsets)}\n0000000000 65535 f \n".encode())
for offset in offsets[1:]:
    data.extend(f"{offset:010} 00000 n \n".encode())
data.extend(f"trailer\n<< /Size {len(offsets)} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
Path(argv[1]).write_bytes(data)
