"""Reads the words in screenshots, for pages that draw their text as a picture."""
import json
import os
import subprocess
import tempfile
from pathlib import Path

from browser import BrowserError

HERE = Path(__file__).resolve().parent


def in_reading_order(lines):
    """Joins pieces that sit side by side, such as the cells of a table row."""
    rows = []
    for line in sorted(lines, key=lambda l: l["y"]):
        if rows and abs(line["y"] - rows[-1][0]["y"]) < max(6, line["h"] * 0.6):
            rows[-1].append(line)
        else:
            rows.append([line])
    return ["  ".join(p["text"] for p in sorted(row, key=lambda l: l["x"])) for row in rows]


def read_images(images, first=True, last=True):
    """Takes PNG pictures of a page, from top to bottom, and returns the lines of text in each one.

    A line cut in half by the edge of a picture is left out, because the pictures overlap and the next one shows it whole.
    first and last say whether these pictures include the top and the bottom of the page.
    """
    if os.name != "nt":
        raise BrowserError("Reading text in images only works on Windows.")
    with tempfile.TemporaryDirectory(prefix="webscrap-") as folder:
        folder = Path(folder)
        paths = []
        for number, image in enumerate(images):
            paths.append(folder / f"{number}.png")
            paths[-1].write_bytes(image)
        (folder / "list.txt").write_text("\n".join(map(str, paths)), encoding="utf-8")
        done = subprocess.run(
            ["powershell", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "RemoteSigned", "-File", str(HERE / "screen.ps1"),
             "-List", str(folder / "list.txt"), "-Out", str(folder / "out.json")],
            stdin=subprocess.DEVNULL, capture_output=True, text=True, errors="replace", timeout=180,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        if not (folder / "out.json").exists():
            reason = next((line.strip() for line in done.stderr.splitlines() if line.strip()), "no details given")
            raise BrowserError(f"Windows couldn't read the text in the image: {reason}")
        pages = json.loads((folder / "out.json").read_text(encoding="utf-8"))["pages"]
    result = []
    for number, page in enumerate(pages):
        top = 0 if first and number == 0 else 4
        bottom = page["height"] + (4 if last and number == len(pages) - 1 else -4)
        result.append(in_reading_order([l for l in page["lines"] if l["y"] >= top and l["y"] + l["h"] <= bottom]))
    return result
