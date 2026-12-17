"""Write a two-page table with captions, a tagged footnote and a final table."""
from pathlib import Path
from sys import argv


def text(x, y, value, size=11):
    return f"BT /F {size} Tf {x} {y} Td ({value}) Tj ET"


def table(y, rows):
    lines = [f"0.6 w 74 {y+14} m 520 {y+14} l S", f"74 {y-5} m 520 {y-5} l S"]
    for i in range(rows + 1):
        cells = ["Model", "Accuracy", "Latency", "Precision", "Recall"] if i == 0 else [
            f"Method {i}", f"{95-i/6:.2f}", f"{6.7+i/4:.2f}", f"{91-i/2:.2f}", f"{92-i/4:.2f}",
        ]
        lines.extend(text(78 + 95*j, y - 15*i, cell, 10) for j, cell in enumerate(cells))
    bottom = y - 15*rows - 5
    lines.append(f"74 {bottom} m 520 {bottom} l S")
    return "\n".join(lines)


def stream(*parts):
    body = "\n".join(parts)
    return f"<< /Length {len(body)} >>\nstream\n{body}\nendstream"


def page(number, extra=""):
    return ("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F 4 0 R >> >> /Contents {number} 0 R {extra} >>")


objects = [
    "<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /MarkInfo << /Marked true >> /StructTreeRoot 8 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>",
    page(5),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
    stream(text(74, 720, "The results in Table 2 show that performance is stable across the three trials."),
           text(74, 676, "Table 2: Comparison of accuracy and latency for the models in our experiment.", 10),
           table(646, 20)),
    page(7, "/StructParents 0"),
    stream(text(74, 676, "Table 2 continued", 10), table(646, 4),
           text(74, 564, "Note: Latency is measured in milliseconds.", 9),
           text(74, 526, "The next paragraph discusses how we selected the final model."),
           "/Note << /MCID 0 >> BDC", text(74, 475, "1 Supporting information for the final model.", 9), "EMC",
           text(74, 423, "The last comparison follows."), table(372, 8)),
    "<< /Type /StructTreeRoot /K 9 0 R /ParentTree 10 0 R /ParentTreeNextKey 1 >>",
    "<< /Type /StructElem /S /Note /Pg 6 0 R /P 8 0 R /K 0 /ID (support) >>",
    "<< /Nums [0 [9 0 R]] >>",
]

pdf = "%PDF-1.7\n"
count = len(objects) + 1
xref = f"xref\n0 {count}\n0000000000 65535 f \n"
for index, body in enumerate(objects, 1):
    xref += f"{len(pdf):010d} 00000 n \n"
    pdf += f"{index} 0 obj\n{body}\nendobj\n"
pdf += xref + f"trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n{len(pdf)}\n%%EOF\n"
Path(argv[1]).write_bytes(pdf.encode("ascii"))
