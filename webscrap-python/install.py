"""Copies the Python backup to its own folder and tells Chrome where to find it. Run through install.bat."""
import base64
import hashlib
import json
import shutil
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
EXTENSION = HERE.parent / "webscrap-extension"
HOME = Path.home() / ".webscrap"

if sys.version_info < (3, 9):
    sys.exit("WebScrap needs Python 3.9 or newer. Get it from https://www.python.org/downloads/")
if not (EXTENSION / "manifest.json").exists():
    sys.exit("The webscrap-extension folder is missing. Keep it next to the webscrap-python folder.")

HOME.mkdir(exist_ok=True)
for name in ("browser.py", "plain.py", "screen.py", "screen.ps1", "webscrap.py", "host.py"):
    shutil.copy(HERE / name, HOME / name)
for name in ("engine.js", "formats.js"):
    shutil.copy(EXTENSION / name, HOME / name)

# Chrome works out an extension's ID from the key in its manifest. Only that extension may start the backup.
key = json.loads((EXTENSION / "manifest.json").read_text(encoding="utf-8"))["key"]
digest = hashlib.sha256(base64.b64decode(key)).hexdigest()[:32]
extension_id = "".join(chr(ord("a") + int(digit, 16)) for digit in digest)

(HOME / "host.bat").write_text(f'@echo off\nchcp 65001 >nul\n"{sys.executable}" -u "%~dp0host.py"\n', encoding="utf-8")
(HOME / "com.webscrap.helper.json").write_text(json.dumps({
    "name": "com.webscrap.helper", "description": "Python backup for the WebScrap extension",
    "path": str(HOME / "host.bat"), "type": "stdio", "allowed_origins": [f"chrome-extension://{extension_id}/"],
}, indent=2), encoding="utf-8")
print(f"Files copied to {HOME}")
