"""Lets the extension use the Python backup. Chrome starts this program and they talk over stdin and stdout."""
import base64
import json
import os
import struct
import sys
import threading

import screen
from browser import BrowserError
from webscrap import Scrape

VERSION = "2.0"
PIECE = 400_000  # Chrome accepts at most 1 MB per message, so long answers are sent in pieces

pipe_in, pipe_out = sys.stdin.buffer, sys.stdout.buffer
sys.stdout = sys.stderr  # anything printed by accident must not end up in the conversation
if os.name == "nt":
    import msvcrt
    msvcrt.setmode(pipe_in.fileno(), os.O_BINARY)
    msvcrt.setmode(pipe_out.fileno(), os.O_BINARY)

writing = threading.Lock()
stopped = threading.Event()


def send(message):
    data = json.dumps(message).encode()
    with writing:
        pipe_out.write(struct.pack("=I", len(data)) + data)
        pipe_out.flush()


def receive():
    head = pipe_in.read(4)
    if len(head) < 4:
        return None
    return json.loads(pipe_in.read(struct.unpack("=I", head)[0]))


def answer(number, result):
    text = json.dumps(result)
    if len(text) < PIECE:
        send({"id": number, "result": result})
        return
    pieces = [text[i:i + PIECE] for i in range(0, len(text), PIECE)]
    for piece in pieces:
        send({"id": number, "of": len(pieces), "text": piece})


def work(message):
    number, command = message.get("id"), message.get("command")
    last = [None]

    def report(text):
        if text != last[0]:
            last[0] = text
            send({"id": number, "progress": text})

    try:
        if command == "hello":
            answer(number, {"version": VERSION})
        elif command == "scrape":
            options = message["options"]
            answer(number, Scrape(message["url"], options, report, stopped.is_set, options.get("hidden", False)).run())
        elif command == "read-image":
            answer(number, screen.read_images([base64.b64decode(message["image"])], message.get("first", True), message.get("last", True))[0])
        else:
            send({"id": number, "error": f"The Python backup doesn't know how to {command}. Run install.bat again."})
    except BrowserError as error:
        send({"id": number, "error": str(error)})
    except Exception as error:  # the extension must always get an answer
        send({"id": number, "error": f"unexpected problem: {type(error).__name__}: {error}"})


def main():
    worker = None
    while (message := receive()) is not None:
        if message.get("command") == "stop":
            stopped.set()
            continue
        if message.get("command") == "scrape":
            stopped.clear()
        worker = threading.Thread(target=work, args=(message,), daemon=True)
        worker.start()
    # The panel was closed: stop the job and let it close its browser window.
    stopped.set()
    if worker:
        worker.join(15)


if __name__ == "__main__":
    main()
