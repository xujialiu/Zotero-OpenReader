"""Write a two-page table with captions, a tagged footnote and a final table."""
from pathlib import Path
from argparse import ArgumentParser

parser = ArgumentParser(description=__doc__)
parser.add_argument("output", type=Path)
parser.add_argument("--detached-header", action="store_true")
parser.add_argument("--chinese", action="store_true")
args = parser.parse_args()

headers = ["模型", "准确率", "延迟", "精度", "召回率"] if args.chinese else [
    "Model", "Accuracy", "Latency", "Precision", "Recall"
]
title = "表 2. 各模型准确率" if args.chinese else "Table 2: Comparison of accuracy and latency for the models in our experiment."
continued = "表 2（续）" if args.chinese else "Table 2 continued"
note = "注：延迟以毫秒计。" if args.chinese else "Note: Latency is measured in milliseconds."


def text(x, y, value, size=11):
    if not value.isascii():
        return f"BT /C {size} Tf {x} {y} Td <{value.encode('utf-16be').hex()}> Tj ET"
    return f"BT /F {size} Tf {x} {y} Td ({value}) Tj ET"


def table(y, rows, header=True):
    lines = [f"0.6 w 74 {y+14} m 520 {y+14} l S", f"74 {y-5} m 520 {y-5} l S"]
    for i in range(0 if header else 1, rows + 1):
        cells = headers if i == 0 else [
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
    cjk = "/C 11 0 R" if args.chinese else ""
    return ("<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F 4 0 R {cjk} >> >> /Contents {number} 0 R {extra} >>")


if args.detached_header:
    continuation = [text(74, 683 if args.chinese else 694, continued, 10),
                    text(78, 660 if args.chinese else 667, " ".join(headers), 10),
                    table(630, 4, header=False),
                    text(74, 550, note, 9)]
else:
    continuation = [text(74, 676, continued, 10), table(646, 4),
                    text(74, 564, note, 9)]


objects = [
    "<< /Type /Catalog /Pages 2 0 R /Lang (en-US) /MarkInfo << /Marked true >> /StructTreeRoot 8 0 R >>",
    "<< /Type /Pages /Count 2 /Kids [3 0 R 6 0 R] >>",
    page(5),
    "<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>",
    stream(*([text(74, 755, "Summary of results", 14)] if args.chinese else []),
           text(74, 720, "表2显示各模型在三次试验中均表现稳定。" if args.chinese else
                "The results in Table 2 show that performance is stable across the three trials."),
           text(74, 676, title, 10),
           table(646, 20)),
    page(7, "/StructParents 0"),
    stream(*continuation,
           text(74, 526, "The next paragraph discusses how we selected the final model."),
           "/Note << /MCID 0 >> BDC", text(74, 475, "1 Supporting information for the final model.", 9), "EMC",
           text(74, 423, "The last comparison follows."), table(372, 8)),
    "<< /Type /StructTreeRoot /K 9 0 R /ParentTree 10 0 R /ParentTreeNextKey 1 >>",
    "<< /Type /StructElem /S /Note /Pg 6 0 R /P 8 0 R /K 0 /ID (support) >>",
    "<< /Nums [0 [9 0 R]] >>",
]

if args.chinese:
    objects[0] = objects[0].replace("en-US", "zh-CN")
    # Standard Chinese CID font with Unicode-to-CID and CID-to-Unicode CMaps.
    objects.extend([
        "<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [12 0 R] >>",
        "<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo "
        "<< /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 /FontDescriptor 13 0 R >>",
        "<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] "
        "/Ascent 880 /Descent -120 /CapHeight 700 /ItalicAngle 0 /StemV 80 >>",
    ])

pdf = "%PDF-1.7\n"
count = len(objects) + 1
xref = f"xref\n0 {count}\n0000000000 65535 f \n"
for index, body in enumerate(objects, 1):
    xref += f"{len(pdf):010d} 00000 n \n"
    pdf += f"{index} 0 obj\n{body}\nendobj\n"
pdf += xref + f"trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n{len(pdf)}\n%%EOF\n"
args.output.write_bytes(pdf.encode("ascii"))
