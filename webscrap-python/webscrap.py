"""Scrapes a web page. The WebScrap extension uses this as its backup, and it also works on its own:

    python webscrap.py https://quotes.toscrape.com --get items,links --pages 3 --as csv
"""
import argparse
import base64
import gzip
import json
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlsplit

import plain
import screen
from browser import Browser, BrowserError, find_browser

HERE = Path(__file__).resolve().parent
HOME = HERE if HERE.name == ".webscrap" else Path.home() / ".webscrap"  # where install.bat puts everything
PROFILE = HOME / "chrome-profile"  # keeps sign-ins for next time, apart from your normal Chrome
TYPES = ["items", "tables", "text", "headings", "links", "images", "contacts", "details", "data", "screen"]


class CannotContinue(BrowserError):
    """Only a person or the site can solve this, so trying other methods would not help."""


def script(name):
    for folder in (HERE, HERE.parent / "webscrap-extension"):
        if (folder / name).exists():
            return (folder / name).read_text(encoding="utf-8")
    raise BrowserError(f"{name} is missing. Keep the webscrap-python and webscrap-extension folders side by side.")


class Scrape:
    """One job: opens the page, then tries each way of reading it until one finds the data."""

    def __init__(self, url, options, report=lambda text: None, stop=lambda: False, hidden=False, profile=PROFILE):
        self.url, self.report, self.stop, self.hidden, self.profile = url, report, stop, hidden, profile
        self.options = {"types": ["items"], "fields": [], "listKey": "", "reach": "page", "maxPages": 10, **options}
        self.engine = script("engine.js")
        self.tried, self.notes = [], []

    def run(self):
        try:
            with Browser(self.profile, self.hidden) as self.browser:
                self.report("opening the page…")
                self.browser.open(self.url)
                self.wait_for_person()
                for name, method, work in (
                    ("Reading the page", "python", self.read_pages),
                    ("Reading the HTML", "python", self.read_html),
                    ("Reading the screen", "screen", self.read_screen),
                ):
                    if self.stop() and self.tried:
                        break
                    try:
                        result = work()
                        if result["sections"]:
                            return self.finish(result, method)
                        self.tried.append(f"{name}: nothing found")
                    except CannotContinue:
                        raise
                    except BrowserError as error:
                        self.tried.append(f"{name}: {error}")
                if (self.browser.status or 0) >= 400:
                    self.tried.append(f"The site answered with error {self.browser.status}")
        except CannotContinue:
            raise
        except BrowserError as error:
            self.tried.append(str(error))
        if not self.stop():
            try:
                result = self.read_download()
                if result["sections"]:
                    return self.finish(result, "python")
                self.tried.append("Downloading the page directly: nothing found")
            except (OSError, ValueError) as error:
                self.tried.append(f"Downloading the page directly: {error}")
        raise BrowserError(". ".join(self.tried) or "Stopped before anything was found")

    def finish(self, result, method):
        now = datetime.now(timezone.utc).isoformat(timespec="seconds")
        return {"scrapedAt": now, "missing": [], **result, "method": method, "notes": self.notes}

    # ---- talking to the reader inside the page

    def frames(self):
        return self.browser.frames(self.engine)

    def ask(self, name, *values, frame=None):
        code = f"__webscrap.{name}({', '.join(json.dumps(v) for v in values)})"
        return self.browser.run(frame or self.frames()[0], code, timeout=60)

    def wait_for_person(self):
        """Some pages need a person first. Wait while the user signs in or completes a check in the window."""
        words = {"check": "The site wants to check that you're human. Complete the check in the window that opened.",
                 "signin": "This page needs you to sign in. Sign in using the window that opened."}
        asked = 0
        while not self.stop():
            try:
                state = self.ask("scan")["state"]
            except BrowserError:
                state = "loading"
            if state in words:
                if self.hidden:
                    raise CannotContinue(words[state].split(".")[0] + ". Run again without --hidden and do it in the window.")
                if not asked:
                    asked = time.monotonic()
                    self.browser.on_page("Page.bringToFront")
                    self.report(words[state])
                elif time.monotonic() - asked > 300:
                    raise CannotContinue("The sign-in or human check wasn't completed within 5 minutes.")
            elif state == "pdf":
                raise CannotContinue("This is a PDF file, not a web page.")
            elif state == "refused":
                code = self.browser.status or 0
                raise CannotContinue("The site refused to show this page" + (f" (error {code})." if code >= 400 else "."))
            elif state != "loading" or not asked:
                return
            self.browser.wait(1)

    # ---- the ways of reading a page

    def read_pages(self):
        options, raw, first, pages, repeats = self.options, {}, None, 0, 0
        seen_responses = 0
        while not self.stop():
            part = self.read_one(raw, pages)
            if part["state"] == "refused":
                raise CannotContinue("The site refused to show this page.")
            responses = self.browser.responses[seen_responses:]
            seen_responses += len(responses)
            if responses and ("data" in options["types"] or not self.ask("countRows", part["raw"])):
                sources = [{"name": "/".join([p for p in urlsplit(r["url"]).path.split("/") if p][-2:]) or "api", "text": r["text"]} for r in responses]
                part["raw"]["data"] = self.ask("dataTables", sources) + (part["raw"].get("data") or [])
            first = first or part["page"]
            if part.get("cut") and not self.notes:
                self.notes.append("This page is very long, so reading stopped after 4 minutes. There may be more.")
            before = self.ask("countRows", raw)
            raw = self.ask("merge", [raw, part["raw"]])
            # One page without anything new can happen (some sites show page 1 twice). Two mean it goes round in a circle.
            if not pages or self.ask("countRows", raw) > before:
                pages, repeats = pages + 1, 0
            else:
                repeats += 1
                if repeats > 1:
                    break
            if options["reach"] != "pages" or pages >= options["maxPages"] or self.stop():
                break
            self.browser.wait(0.8)  # go easy on the site
            if not self.next_page():
                break
        if "screen" in options["types"]:
            raw["screen"] = self.screen_rows()
        types = options["types"] + (["data"] if raw.get("data") and "data" not in options["types"] else [])
        return self.ask("finalize", raw, first or {"title": self.url, "url": self.url}, types)

    def read_one(self, raw, pages):
        known = self.ask("countRows", raw)
        frames, top_done = [], 0
        while True:
            # Frames inside the page often load after it, so start reading those as they appear.
            for frame in self.frames():
                if frame not in frames:
                    if frames and self.browser.sessions[0] == frame[0] and self.frames()[0] == frame:
                        raise BrowserError("the page changed while it was being read")
                    self.ask("start", self.options, frame=frame)
                    frames.append(frame)
            self.browser.wait(0.25)
            states = []
            for frame in list(frames):
                try:
                    if self.stop():
                        self.ask("stop", frame=frame)
                    states.append(self.ask("poll", frame=frame) or {"done": True, "rows": 0, "error": "", "note": ""})
                except BrowserError:
                    if frame == frames[0]:
                        raise
                    frames.remove(frame)  # an embedded frame went away
            if states[0]["error"]:
                raise BrowserError(states[0]["error"])
            rows = known + sum(s["rows"] for s in states)
            self.report(f"page {pages + 1}, {rows:,} rows" + (f", {states[0]['note']}" if states[0]["note"] else ""))
            if states[0]["done"]:
                top_done = top_done or time.monotonic()
                if all(s["done"] for s in states) or time.monotonic() - top_done > 20:
                    break
        results = [r for r in (self.ask("take", frame=f) for f in frames) if r]
        extra = [r["raw"] for r in results[1:] if r["state"] == "ok"]
        return {**results[0], "raw": self.ask("merge", [results[0]["raw"], *extra], True)}

    def next_page(self):
        before, loader = self.ask("fingerprint"), self.browser.loader()
        self.browser.loaded = False
        for frame in self.frames():
            step = self.ask("next", frame=frame)
            if step:
                break
        else:
            return False
        if not step["clicked"]:
            self.browser.open(step["href"])
            return True
        began = time.monotonic()
        while time.monotonic() - began < 15:
            self.browser.wait(0.25)
            if self.browser.loader() != loader:
                self.browser.wait_loaded()
                return True
            try:
                if self.ask("fingerprint") != before:
                    return True
            except BrowserError:
                continue  # between two pages
            if step["href"] and time.monotonic() - began > 5:
                self.browser.open(step["href"])
                return True
        return False

    def read_html(self):
        self.report("trying a second way of reading the page…")
        return plain.read(self.browser.html(), self.url, self.options["types"])

    def screen_rows(self):
        self.report("reading the text on the screen…")
        self.browser.on_page("Emulation.setDeviceMetricsOverride", {"width": 1280, "height": 900, "deviceScaleFactor": 2, "mobile": False})
        images = []
        while not self.stop() or not images:
            step = self.ask("screenStep", len(images))
            self.browser.wait(0.4)
            images.append(self.browser.screenshot())
            if not step["more"]:
                break
        rows = []
        for number, lines in enumerate(screen.read_images(images), 1):
            recent = {re.sub(r"\W", "", r[1]).lower() for r in rows[-15:]}  # neighbouring screens overlap a little
            rows += [[str(number), line] for line in lines if re.sub(r"\W", "", line).lower() not in recent]
        return rows

    def read_screen(self):
        rows = self.screen_rows()
        return self.ask("finalize", {"screen": rows}, {"title": self.ask("scan") and self.browser.run(self.frames()[0], "document.title") or self.url, "url": self.url}, ["screen"])

    def read_download(self):
        self.report("downloading the page without a browser…")
        request = urllib.request.Request(self.url, headers={"User-Agent": "Mozilla/5.0 (compatible; WebScrap/2.0)", "Accept": "text/html,*/*;q=0.8", "Accept-Encoding": "gzip, deflate"})
        with urllib.request.urlopen(request, timeout=20) as response:
            body = response.read(20_000_000)
            encoding = response.headers.get("Content-Encoding", "")
            charset = response.headers.get_content_charset()
        if encoding == "gzip":
            body = gzip.decompress(body)
        elif encoding == "deflate":
            body = zlib.decompress(body, -zlib.MAX_WBITS if body[:1] != b"\x78" else zlib.MAX_WBITS)
        named = re.search(rb"charset=[\"']?([\w-]+)", body[:4000])
        try:
            html = body.decode(charset or (named and named[1].decode()) or "utf-8", "replace")
        except LookupError:
            html = body.decode("utf-8", "replace")
        return plain.read(html, self.url, self.options["types"])


def save(data, kind, folder):
    """Writes the result using the same formats as the extension. Returns the files."""
    folder.mkdir(parents=True, exist_ok=True)
    code = script("formats.js") + f"""
      ;Formats.files({json.dumps(data)}, {json.dumps("html" if kind == "pdf" else kind)}).map(({{ name, text, bytes }}) => {{
        if (!bytes) return {{ name, text }};
        let s = ""; for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.subarray(i, i + 8192));
        return {{ name, base64: btoa(s) }};
      }})"""
    with tempfile.TemporaryDirectory(prefix="webscrap-", ignore_cleanup_errors=True) as temp:
        with Browser(Path(temp, "profile"), hidden=True) as browser:
            files = browser.run(browser.frames("0")[0], code, timeout=60)
        paths = []
        for file in files:
            path = folder / file["name"]
            if kind == "pdf":
                page = Path(temp, "page.html")
                page.write_text(file["text"], encoding="utf-8")
                path = path.with_suffix(".pdf")
                subprocess.run([find_browser(), "--headless=new", f"--user-data-dir={Path(temp, 'pdf')}", "--no-pdf-header-footer", f"--print-to-pdf={path.resolve()}", page.as_uri()],
                               stdin=subprocess.DEVNULL, capture_output=True, timeout=90)
                if not path.exists():
                    raise BrowserError("Chrome couldn't make the PDF.")
            elif "base64" in file:
                path.write_bytes(base64.b64decode(file["base64"]))
            else:
                path.write_text(file["text"], encoding="utf-8", newline="")
            paths.append(path)
    return paths


def main():
    parser = argparse.ArgumentParser(description="Collect data from a web page.")
    parser.add_argument("url")
    parser.add_argument("--get", default="items", help=f"what to collect, separated by commas: {', '.join(TYPES)}")
    parser.add_argument("--field", action="append", default=[], metavar="NAME=SELECTOR", help="exact data, for example --field \"Price=.price\". Can be repeated")
    parser.add_argument("--pages", type=int, default=1, help="how many pages to read by following the Next button")
    parser.add_argument("--as", dest="kind", default="csv", choices=["csv", "xlsx", "pdf", "md", "json", "txt", "html"])
    parser.add_argument("--to", default=".", help="folder to save in")
    parser.add_argument("--hidden", action="store_true", help="don't show the browser window")
    args = parser.parse_args()

    url = args.url if re.match(r"https?://", args.url) else f"https://{args.url}"
    fields = [dict(zip(("name", "selector", "mode"), (*f.split("=", 1), "text"))) for f in args.field if "=" in f]
    types = (["custom"] if fields else []) + ([] if fields and args.get == "items" else [t.strip() for t in args.get.split(",") if t.strip()])
    unknown = [t for t in types if t not in TYPES and t != "custom"]
    if unknown:
        parser.error(f"--get doesn't know {', '.join(unknown)}. Choose from {', '.join(TYPES)}.")
    options = {"types": types, "fields": fields, "reach": "pages" if args.pages > 1 else "page", "maxPages": args.pages}

    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(errors="replace")  # some consoles can't show every letter
    last = [""]

    def report(text):
        if text != last[0]:
            print(f"\r{text:<78}", end="", flush=True)
            last[0] = text

    try:
        data = Scrape(url, options, report, hidden=args.hidden).run()
        print()
        for section in data["sections"]:
            print(f"{section['title']}: {len(section['rows']):,} rows")
        if data["missing"]:
            print(f"Not found: {', '.join(data['missing'])}")
        for path in save(data, args.kind, Path(args.to)):
            print(f"Saved {path.resolve()}")
    except BrowserError as error:
        sys.exit(f"\nThat didn't work. {error}")
    except KeyboardInterrupt:
        sys.exit("\nStopped.")


if __name__ == "__main__":
    main()
