// Reads the words in one image: clicked on the page, chosen from the computer, dropped or pasted.
// The Python backup does the reading, with the text recognition that is built into Windows.
(() => {
  let words = "";

  // ---------- clicking an image on the page

  // Runs in the page. Frames the image under the mouse, and sends the one that is clicked.
  function choose() {
    globalThis.__webscrapImage?.();
    const make = (tag, css, text = "") => Object.assign(document.createElement(tag), { textContent: text, style: css });
    const place = make("div", "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none");
    const frame = make("div", "position:fixed;display:none;box-sizing:border-box;border:4px solid #2036f5;border-radius:14px;background:rgb(205 251 62/.28);box-shadow:0 0 0 4px #fff");
    const label = make("div", "position:fixed;left:50%;bottom:22px;transform:translateX(-50%);padding:12px 20px 14px;border-radius:20px 16px 22px 17px;background:#0d1136;color:#fff;font:700 16px/1.2 system-ui,sans-serif;box-shadow:0 0 0 4px #fff,0 10px 24px rgb(13 17 54/.3);white-space:nowrap", "click an image · esc to stop");
    place.attachShadow({ mode: "closed" }).append(frame, ...(window === top ? [label] : []));
    document.documentElement.append(place);

    const background = (node) => getComputedStyle(node).backgroundImage.match(/url\("(.*?)"\)/)?.[1];
    // The image can be below something see-through, so look at everything under the mouse.
    const under = (e) => {
      const nodes = [e.composedPath()[0], ...document.elementsFromPoint(e.clientX, e.clientY)].filter((n) => n?.localName && n !== document.body && n !== document.documentElement);
      return nodes.find((n) => n.matches("img, canvas, video[poster], image")) || nodes.find(background);
    };
    const addressOf = async (node) => {
      if (node.localName === "canvas") return node.toDataURL("image/png");
      const src = { img: () => node.currentSrc || node.src, video: () => node.poster, image: () => new URL(node.href.baseVal, document.baseURI).href }[node.localName]?.() || background(node) || "";
      if (!src.startsWith("blob:")) return src;
      const blob = await (await fetch(src)).blob(); // only the page itself can open these
      return new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob); });
    };
    const send = (message) => chrome.runtime.sendMessage(message).catch(() => {});

    const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
    const move = (e) => {
      const box = under(e)?.getBoundingClientRect();
      frame.style.display = box ? "block" : "none";
      if (box) Object.assign(frame.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`, height: `${box.height}px` });
    };
    const click = async (e) => {
      block(e);
      const node = under(e);
      if (!node) return;
      stop();
      const bigger = [...(node.srcset || "").matchAll(/(\S+)\s+(\d+)w/g)].sort((a, b) => b[2] - a[2])[0]?.[1];
      send({ type: "image-chosen", src: await addressOf(node).catch(() => ""), bigger: bigger ? new URL(bigger, document.baseURI).href : "", name: node.getAttribute("alt") || node.getAttribute("title") || "" });
    };
    const key = (e) => { if (e.key === "Escape") { block(e); stop(); send({ type: "image-cancel" }); } };
    const listeners = [["mousemove", move], ["click", click], ["keydown", key], ...["pointerdown", "mousedown", "pointerup", "mouseup"].map((type) => [type, block])];
    const stop = () => { listeners.forEach(([type, f]) => removeEventListener(type, f, true)); place.remove(); delete globalThis.__webscrapImage; };
    listeners.forEach(([type, f]) => addEventListener(type, f, true));
    globalThis.__webscrapImage = stop;
  }

  let page = 0; // the tab in which an image is being chosen
  async function setChoosing(on) {
    if (on === choosing) return;
    choosing = on;
    if (on) page = tab.id;
    const run = (func) => chrome.scripting.executeScript({ target: { tabId: page, allFrames: true }, func });
    try { await run(on ? choose : () => globalThis.__webscrapImage?.()); } catch {
      if (on) notice("Chrome doesn't let me pick images on this page. Paste a screenshot instead.");
      choosing = false;
    }
    $("readPage").lastElementChild.textContent = choosing ? "Never mind" : "Click an image";
    if (choosing) scrollTo(0, 0);
    greet();
  }
  $("readPage").onclick = () => { if (tab) setChoosing(!choosing); };
  for (const id of ["pick", "scrape", "useBackup", "readFile"]) $(id).addEventListener("click", () => setChoosing(false));
  chrome.tabs.onActivated.addListener(() => setChoosing(false));
  chrome.tabs.onUpdated.addListener((id, change) => { if (id === page && change.status === "loading") setChoosing(false); });
  chrome.runtime.onMessage.addListener((message, sender) => {
    if (!choosing || sender.tab?.id !== page) return;
    if (message.type === "image-cancel") setChoosing(false);
    if (message.type !== "image-chosen") return;
    const { src, bigger, name } = message, { url } = sender.tab;
    setChoosing(false);
    read(name.trim().slice(0, 80) || `Image from ${host}`, url, async () => {
      Images.start();
      await Images.from(url);
      return (await Images.get(src, bigger ? { full: { [src]: [bigger] } } : {})).blob;
    });
  });

  // ---------- images from the computer

  const readFile = (file) => { if (file) read(file.name.replace(/\.\w+$/, "") || "Image", "", async () => file); };
  $("readFile").onclick = () => $("file").click();
  $("file").onchange = () => { readFile($("file").files[0]); $("file").value = ""; };
  const imageIn = (from) => [...(from?.files || [])].find((f) => f.type.startsWith("image/"));
  document.addEventListener("paste", (e) => {
    const file = imageIn(e.clipboardData);
    if (file) { e.preventDefault(); read("Pasted image", "", async () => file); }
  });
  document.addEventListener("dragover", (e) => { if (e.dataTransfer.types.includes("Files")) e.preventDefault(); });
  document.addEventListener("drop", (e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); readFile(imageIn(e.dataTransfer)); } });

  // ---------- reading

  // Small images are enlarged, because Windows misses tiny letters. Very big ones are made smaller, so they can be sent.
  async function toPng(blob) {
    const url = URL.createObjectURL(blob), img = new Image();
    try {
      img.src = url;
      await img.decode();
      const width = img.naturalWidth || 800, height = img.naturalHeight || 600, longest = Math.max(width, height);
      const by = Math.min(Math.max(1, Math.min(3, 1800 / longest)), 8000 / longest, Math.sqrt(12e6 / (width * height)));
      const canvas = el("canvas", { width: Math.max(1, Math.round(width * by)), height: Math.max(1, Math.round(height * by)) }), pen = canvas.getContext("2d");
      pen.fillStyle = "#fff";
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.imageSmoothingQuality = "high";
      pen.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png").split(",")[1];
    } catch { throw new Error("I can't open this image. Try a PNG or JPG."); } finally { URL.revokeObjectURL(url); }
  }
  async function read(title, url, getImage) {
    if (running) return;
    if (!backupReady) await checkBackup();
    if (!backupReady) return notice("Reading images needs the Python backup. Open the webscrap-python folder and double-click install.bat once.");
    await setPicking(false);
    running = true;
    stopping = false;
    steps = [];
    drawSteps();
    $("run").hidden = true;
    show("run");
    card({ mood: "work", label: "Reading it…", line: title, progress: -1 });
    say("Reading the words in the image.");
    try {
      const blob = await getImage().catch(() => { throw new Error(stopping ? "Stopped." : "The website kept that image. Take a screenshot of it and paste it here."); });
      const lines = await Helper.request("read-image", { image: await toPng(blob), first: true, last: true });
      if (stopping) throw new Error("Stopped.");
      if (!lines.length) throw new Error("No words in this one. Try a bigger or sharper image.");
      const data = { title, url, scrapedAt: new Date().toISOString(), method: "image", notes: [], missing: [], sections: [{ id: "screen", title: "Text in image", columns: ["Text"], rows: lines.map((line) => [line]) }] };
      await Store.save(data);
      words = lines.join("\n");
      $("last").hidden = false;
      $("grab").hidden = true;
      $("words").hidden = false;
      const line = "Copy the words, or see the haul to save them as a file.";
      celebrate({ data, zip: null, number: lines.length, label: lines.length === 1 ? "line read" : "lines read", line, saved: `${plural(lines.length, "line", "lines")} read. ${line}`, notes: ["I read this from an image, so check it for mistakes."] });
    } catch (e) {
      fail(e.message);
      $("retry").textContent = "Pick another one";
      $("retry").onclick = () => { show("setup"); greet(); refresh(); $("reader").scrollIntoView({ block: "center" }); };
    }
    running = false;
  }
  $("words").onclick = async () => {
    const label = $("words").lastElementChild;
    label.textContent = await navigator.clipboard.writeText(words).then(() => "Copied!", () => "Chrome said no. Try again");
    setTimeout(() => { label.textContent = "Copy the words"; }, 1800);
  };
})();
