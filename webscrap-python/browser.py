"""Starts Chrome (or Edge) and controls it through its DevTools connection.

Uses only Python's standard library, so there is nothing to install.
"""
import base64
import json
import os
import select
import shutil
import socket
import struct
import subprocess
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit


try:
    import msvcrt

    def lock(file, on=True):
        file.seek(0)
        msvcrt.locking(file.fileno(), msvcrt.LK_NBLCK if on else msvcrt.LK_UNLCK, 1)
except ImportError:  # Mac and Linux
    import fcntl

    def lock(file, on=True):
        fcntl.flock(file, fcntl.LOCK_EX | fcntl.LOCK_NB if on else fcntl.LOCK_UN)


class BrowserError(Exception):
    """A problem described in words that can be shown to the user."""


def find_browser():
    roots = [os.environ.get(name) for name in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    for app in ("Google/Chrome/Application/chrome.exe", "Microsoft/Edge/Application/msedge.exe", "BraveSoftware/Brave-Browser/Application/brave.exe"):
        for root in filter(None, roots):
            if Path(root, app).exists():
                return str(Path(root, app))
    for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
        if shutil.which(name):
            return shutil.which(name)
    raise BrowserError("Chrome or Edge isn't installed.")


class WebSocket:
    """The small part of the WebSocket protocol that DevTools needs."""

    def __init__(self, url):
        parts = urlsplit(url)
        self.sock = socket.create_connection((parts.hostname, parts.port), timeout=10)
        self.sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
        self.buffer = bytearray()
        self.message = bytearray()
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((
            f"GET {parts.path} HTTP/1.1\r\nHost: {parts.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n").encode())
        while b"\r\n\r\n" not in self.buffer:
            if not self._read(10):
                raise BrowserError("Chrome didn't answer.")
        head, _, rest = bytes(self.buffer).partition(b"\r\n\r\n")
        if b" 101" not in head.split(b"\r\n")[0]:
            raise BrowserError("Chrome refused the connection.")
        self.buffer = bytearray(rest)

    def _read(self, timeout):
        if not select.select([self.sock], [], [], max(0, timeout))[0]:
            return False
        try:
            data = self.sock.recv(1 << 18)
        except OSError:
            data = b""
        if not data:
            raise BrowserError("The browser window was closed.")
        self.buffer += data
        return True

    @staticmethod
    def _mask(data, mask):
        size = len(data)
        pattern = (mask * (size // 4 + 1))[:size]
        return (int.from_bytes(data, "little") ^ int.from_bytes(pattern, "little")).to_bytes(size, "little")

    def send(self, text, opcode=1):
        data = text.encode() if isinstance(text, str) else bytes(text)
        size, mask = len(data), os.urandom(4)
        if size < 126:
            head = struct.pack(">BB", 0x80 | opcode, 0x80 | size)
        elif size < 1 << 16:
            head = struct.pack(">BBH", 0x80 | opcode, 0x80 | 126, size)
        else:
            head = struct.pack(">BBQ", 0x80 | opcode, 0x80 | 127, size)
        try:
            self.sock.sendall(head + mask + self._mask(data, mask))
        except OSError:
            raise BrowserError("The browser window was closed.") from None

    def receive(self, timeout):
        """Returns the next message, or None if none arrives in time."""
        end = time.monotonic() + timeout
        while True:
            frame = self._frame()
            if frame is None:
                if not self._read(end - time.monotonic()):
                    return None
                continue
            final, opcode, data = frame
            if opcode == 8:
                raise BrowserError("The browser window was closed.")
            if opcode == 9:
                self.send(data, 10)
            elif opcode in (0, 1, 2):
                self.message += data
                if final:
                    text = self.message.decode("utf-8", "replace")
                    self.message = bytearray()
                    return text

    def _frame(self):
        buf = self.buffer
        if len(buf) < 2:
            return None
        size, start = buf[1] & 0x7F, 2
        if size == 126:
            start = 4
        elif size == 127:
            start = 10
        if len(buf) < start:
            return None
        if start > 2:
            size = int.from_bytes(buf[2:start], "big")
        if len(buf) < start + size:
            return None
        final, opcode, data = bool(buf[0] & 0x80), buf[0] & 0x0F, bytes(buf[start:start + size])
        del buf[:start + size]
        return final, opcode, data


class Browser:
    """One Chrome window with its own profile, separate from the user's normal Chrome."""

    FLAGS = [
        "--remote-debugging-port=0", "--no-first-run", "--no-default-browser-check", "--window-size=1280,900",
        # Keep loading content even when another window covers this one.
        "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-background-timer-throttling",
    ]
    # Some sites hide content in "closed" shadow roots. Opening them lets the page be read in full.
    OPEN_SHADOWS = "{const f=Element.prototype.attachShadow;Element.prototype.attachShadow=function(o){return f.call(this,{...o,mode:'open'})}}"

    START_LIMIT = 45  # seconds. The first start on a slow computer can take a while

    def __init__(self, profile, hidden=False):
        self.profile = Path(profile)
        self.hidden = hidden
        self.process = self.socket = self.target = None
        self.last_id = 0
        self.answers, self.callbacks = {}, {}

    def __enter__(self):
        self.profile.mkdir(parents=True, exist_ok=True)
        try:
            with self._turn():
                self._start()
                self._open_tab()
        except BaseException:
            self.close()
            raise
        return self

    def __exit__(self, *_):
        self.close()

    @contextmanager
    def _turn(self):
        """Several backups can share one window. This lets only one at a time start it, join it or close it."""
        end = time.monotonic() + 150
        with open(self.profile / "webscrap.lock", "a+b") as file:
            while True:
                try:
                    lock(file)  # the system frees it if this program is stopped in any way
                    break
                except OSError:
                    if time.monotonic() > end:
                        raise BrowserError("Another scrape is still starting. Try again in a minute.") from None
                    time.sleep(0.1)
            try:
                yield
            finally:
                lock(file, on=False)

    def _start(self):
        port_file = self.profile / "DevToolsActivePort"
        self.socket = self._connect(port_file)  # a window that is already open
        if self.socket:
            return
        command = [find_browser(), *self.FLAGS, f"--user-data-dir={self.profile}"]
        if self.hidden:
            command.append("--headless=new")
        quiet = subprocess.DEVNULL
        for _ in range(2):  # a start that gets stuck usually works the second time
            port_file.unlink(missing_ok=True)
            self.process = subprocess.Popen([*command, "about:blank"], stdin=quiet, stdout=quiet, stderr=quiet)
            end = time.monotonic() + self.START_LIMIT
            while time.monotonic() < end:
                time.sleep(0.1)
                self.socket = self._connect(port_file)
                if self.socket:
                    return
            self.process.kill()
            self.process.wait(10)
        raise BrowserError("Chrome didn't start. Try again in a minute, or restart the computer if it keeps happening.")

    @staticmethod
    def _connect(port_file):
        try:
            port, path = port_file.read_text().split()
            return WebSocket(f"ws://127.0.0.1:{port}{path}")
        except (OSError, ValueError, BrowserError):
            return None

    def close(self):
        with self._turn():
            shared = False
            if self.socket:
                try:
                    # Another backup may be using a tab of its own in this browser. If so, close only ours.
                    shared = any(t["type"] == "page" and t["targetId"] != self.target and t.get("openerId") != self.target
                                 and t["url"] != "about:blank" and not t["url"].startswith("chrome")
                                 for t in self.call("Target.getTargets", timeout=5)["targetInfos"])
                    if shared:
                        self.call("Target.closeTarget", {"targetId": self.target}, timeout=5)
                    else:
                        self.call("Browser.close", timeout=5)
                        self.wait(5)  # ends as soon as the browser is gone
                except BrowserError:
                    pass
                self.socket.sock.close()
                self.socket = None
            if self.process and not shared:
                try:
                    self.process.wait(8)
                except subprocess.TimeoutExpired:
                    self.process.kill()

    # ---- commands and events

    def later(self, method, params=None, session=None, done=None):
        """Sends a command without waiting. done(result) is called if it succeeds."""
        self.last_id += 1
        message = {"id": self.last_id, "method": method, "params": params or {}}
        if session:
            message["sessionId"] = session
        self.callbacks[self.last_id] = done or (lambda result: None)
        self.socket.send(json.dumps(message))
        return self.last_id

    def call(self, method, params=None, session=None, timeout=30):
        number = self.later(method, params, session)
        del self.callbacks[number]
        end = time.monotonic() + timeout
        while number not in self.answers:
            if time.monotonic() > end:
                raise BrowserError("The page isn't responding.")
            self._pump(end - time.monotonic())
        answer = self.answers.pop(number)
        if "error" in answer:
            raise BrowserError(answer["error"].get("message", "Chrome reported a problem."))
        return answer["result"]

    def wait(self, seconds):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            self._pump(end - time.monotonic())

    def _pump(self, timeout):
        text = self.socket.receive(max(0, timeout))
        if text is None:
            return
        message = json.loads(text)
        if "id" not in message:
            self._event(message["method"], message.get("params", {}), message.get("sessionId"))
        elif message["id"] in self.callbacks:
            done = self.callbacks.pop(message["id"])
            if "result" in message:
                done(message["result"])
        else:
            self.answers[message["id"]] = message

    def _event(self, method, params, session):
        if method == "Page.javascriptDialogOpening":  # pop-up messages freeze the page until they are answered
            self.later("Page.handleJavaScriptDialog", {"accept": params["type"] == "beforeunload"}, session)
        elif method == "Target.attachedToTarget":
            child = params["sessionId"]
            if params["targetInfo"]["type"] == "iframe":
                self.sessions.append(child)
                self._prepare(child)
            self.later("Runtime.runIfWaitingForDebugger", session=child)
        elif method == "Target.detachedFromTarget" and params["sessionId"] in self.sessions:
            if params["sessionId"] == self.sessions[0]:
                raise BrowserError("The browser window was closed.")
            self.sessions.remove(params["sessionId"])
        elif method == "Page.loadEventFired" and session == self.sessions[0]:
            self.loaded = True
        elif method == "Inspector.targetCrashed":
            raise BrowserError("The page crashed.")
        elif method == "Network.responseReceived":
            response = params["response"]
            if params["type"] == "Document" and session == self.sessions[0] and params.get("frameId") == self.main_frame:
                self.status = response["status"]
            elif "json" in response["mimeType"] and len(self.responses) < 300:
                self.pending[session, params["requestId"]] = response["url"]
        elif method == "Network.loadingFinished":
            url = self.pending.pop((session, params["requestId"]), None)
            if url and params["encodedDataLength"] < 20_000_000:
                def keep(result):
                    if not result["base64Encoded"]:
                        self.responses.append({"url": url, "text": result["body"]})
                self.later("Network.getResponseBody", {"requestId": params["requestId"]}, session, keep)

    def _prepare(self, session):
        self.later("Page.enable", session=session)
        self.later("Network.enable", session=session)
        self.later("Page.addScriptToEvaluateOnNewDocument", {"source": self.OPEN_SHADOWS}, session)
        self.later("Target.setAutoAttach", {"autoAttach": True, "waitForDebuggerOnStart": True, "flatten": True}, session)

    # ---- the page

    def _open_tab(self):
        self.sessions, self.pending, self.responses, self.worlds = [], {}, [], {}
        self.loaded, self.status, self.main_frame = True, None, None
        if self.process:  # a browser we just started has an empty tab
            pages = [t for t in self.call("Target.getTargets")["targetInfos"] if t["type"] == "page"]
            self.target = next((t["targetId"] for t in pages if t["url"] == "about:blank"), None)
        if not self.target:
            self.target = self.call("Target.createTarget", {"url": "about:blank", "newWindow": True})["targetId"]
        self.sessions.append(self.call("Target.attachToTarget", {"targetId": self.target, "flatten": True})["sessionId"])
        self._prepare(self.sessions[0])
        self.main_frame = self.call("Page.getFrameTree", session=self.sessions[0])["frameTree"]["frame"]["id"]
        self.on_page("Page.navigate", {"url": "about:blank#webscrap"})  # shows other backups that this tab is taken

    def on_page(self, method, params=None, timeout=30):
        return self.call(method, params, self.sessions[0], timeout)

    def open(self, url):
        self.loaded, self.status = False, None
        problem = self.on_page("Page.navigate", {"url": url}, timeout=60).get("errorText")
        if problem == "net::ERR_ABORTED":
            raise BrowserError("This link is a file to download, not a web page.")
        if problem:
            raise BrowserError(f"The page couldn't be opened ({problem.removeprefix('net::')}).")
        self.wait_loaded()

    def wait_loaded(self, longest=30):
        end = time.monotonic() + longest
        while not self.loaded and time.monotonic() < end:
            self.wait(0.1)

    def loader(self):
        """Changes whenever a new page opens in the window."""
        return self.on_page("Page.getFrameTree")["frameTree"]["frame"]["loaderId"]

    def frames(self, script):
        """Prepares every frame of the page by running script in it once. Returns their contexts, main frame first."""
        found = []
        for session in list(self.sessions):
            try:
                waiting = [self.call("Page.getFrameTree", session=session)["frameTree"]]
            except BrowserError:
                continue
            while waiting:
                node = waiting.pop(0)
                waiting += node.get("childFrames", [])
                key = (session, node["frame"]["id"], node["frame"].get("loaderId"))
                try:
                    if key not in self.worlds:
                        world = self.call("Page.createIsolatedWorld", {"frameId": key[1], "worldName": "webscrap"}, session)
                        context = (session, world["executionContextId"])
                        self.run(context, script)
                        self.worlds[key] = context
                    found.append(self.worlds[key])
                except BrowserError:
                    self.worlds.pop(key, None)
        if not found:
            raise BrowserError("The page isn't responding.")
        return found

    def run(self, context, code, timeout=30):
        """Runs JavaScript in one frame and returns its value."""
        session, number = context
        answer = self.call("Runtime.evaluate", {
            "expression": code, "contextId": number, "returnByValue": True, "awaitPromise": True}, session, timeout)
        if "exceptionDetails" in answer:
            details = answer["exceptionDetails"]
            text = details.get("exception", {}).get("description") or details.get("text", "")
            raise BrowserError(text.split("\n")[0].removeprefix("Error: ") or "The page reported a problem.")
        return answer["result"].get("value")

    def html(self):
        """The page as Chrome sees it now, including shadow DOM."""
        root = self.on_page("DOM.getDocument", {"depth": 0})["root"]["nodeId"]
        return self.on_page("DOM.getOuterHTML", {"nodeId": root, "includeShadowDOM": True})["outerHTML"]

    def screenshot(self):
        return base64.b64decode(self.on_page("Page.captureScreenshot", {"format": "png"})["data"])
