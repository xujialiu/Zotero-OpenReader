"""Generate an independent vector chart with selectable panel headings and scale labels."""
from pathlib import Path
from sys import argv


def text(x, y, words, size=10, font="F"):
    return f"BT /{font} {size} Tf {x} {y} Td ({words}) Tj ET"


def panel(x, y, letter, name, values):
    parts = [text(x, y, letter, 9, "B"), text(x + 12, y, name, 8)]
    for i, value in enumerate(values):
        top = y - 20 - 17 * i
        parts += [text(x + 4, top, ["North", "South", "East", "West"][i], 8),
                  f"0.4 g {x+45} {top} {value} 6 re f 0 g"]
    for i, label in enumerate(["0", "25", "50", "75"]):
        parts.append(text(x + 43 + 28 * i, y - 91, label, 8))
    return parts


parts = [text(60, 735, "The shaded bars in Figure 7 summarize the counts in each district."),
         text(60, 711, "The surrounding paragraphs describe how the observations were collected."),
         text(60, 668, "Figure 7. A comparison of four districts across seasons.", 9)]
for x, y, letter, name, values in [
        (65, 640, "A", "Spring survey", [40, 32, 63, 30]), (307, 640, "B", "Summer survey", [25, 50, 74, 40]),
        (65, 490, "C", "Autumn survey", [52, 22, 46, 57]), (307, 490, "D", "Winter survey", [31, 56, 44, 65])]:
    parts.extend(panel(x, y, letter, name, values))
parts += [text(65, 383, "Panels A-D: Seasonal district totals.", 8),
          text(60, 318, "The following passage describes the field methods."),
          text(60, 294, "A short observation required a second visit to complete the record.")]
stream = "\n".join(parts)
objects = ["<< /Type /Catalog /Pages 2 0 R /Lang (en-US) >>", "<< /Type /Pages /Count 1 /Kids [3 0 R] >>",
           "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F 4 0 R /B 5 0 R >> >> /Contents 6 0 R >>",
           "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>", "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>",
           f"<< /Length {len(stream)} >>\nstream\n{stream}\nendstream"]
data = bytearray(b"%PDF-1.7\n")
offsets = []
for index, obj in enumerate(objects, 1):
    offsets.append(len(data))
    data.extend(f"{index} 0 obj\n{obj}\nendobj\n".encode("ascii"))
start = len(data)
data.extend(f"xref\n0 {len(objects)+1}\n0000000000 65535 f \n".encode())
for offset in offsets:
    data.extend(f"{offset:010} 00000 n \n".encode())
data.extend(f"trailer\n<< /Size {len(objects)+1} /Root 1 0 R >>\nstartxref\n{start}\n%%EOF\n".encode())
Path(argv[1]).write_bytes(data)
