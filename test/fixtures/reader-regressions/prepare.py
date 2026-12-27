"""Print a fresh directory of disposable reader inputs."""

from pathlib import Path
from tempfile import mkdtemp
from zipfile import ZipFile


def prepare():
    with ZipFile(Path(__file__).with_name("inputs.zip")) as archive:
        files = {name: archive.read(name) for name in (
            "position-A.epub", "position-B.epub", "harvest.json",
            "resume-gap.pdf", "prefetch-A.pdf", "prefetch-B.pdf",
            "snapshot-internal-scroller.html", "compound.epub",
        )}
    files["position-linked.epub"] = files["position-A.epub"]
    scratch = Path(mkdtemp(prefix="reader-regressions-")).resolve()
    for name, data in files.items():
        with (scratch / name).open("xb") as output:
            output.write(data)
    return scratch


if __name__ == "__main__":
    print(prepare())
