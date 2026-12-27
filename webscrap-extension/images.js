// Finds the pictures on a page and in a result, gets the real files from the website, and packs them in a ZIP.
const Images = (() => {
  const TINY = 64; // pictures from the whole page that are smaller than this are nearly always icons
  const MOST_BYTES = 2e9; // an ordinary ZIP can't hold more than 4 GB, and Chrome gets slow long before that
  let stopper = new AbortController();

  // ---------- on the page

  // Runs in the page, next to the engine. The tables hold each picture's address as the page shows it, often a small version.
  // full: { address: [bigger versions, best first] }. names: { address: what the page calls it }, for pictures without a description.
  // extra and stored are pictures that the engine doesn't list:
  // [description, address] for backgrounds and video covers, and [description, contents] for ones written into the page itself.
  async function look(everything, counting) {
    if (!globalThis.__webscrap) return null;
    const { all, within, imageUrl, refreshRoots, clean } = globalThis.__webscrap.tools;
    refreshRoots();
    const absolute = (u) => { try { return new URL(u, document.baseURI).href; } catch { return ""; } };
    // "a-300.jpg 300w, a-900.jpg 900w" becomes its addresses, the biggest first. Addresses can have commas in them too.
    const sizes = (set) => {
      const found = [];
      for (const word of (set || "").replace(/(\s[\d.]+[wx]),/g, "$1 ").split(/\s+/)) {
        const url = word.endsWith(",") ? word.slice(0, -1) : word;
        if (/^[\d.]{1,9}[wx]$/.test(url)) { if (found.length) found.at(-1).size = parseFloat(url); } else if (url) found.push({ url: absolute(url), size: 1 });
      }
      return found.sort((a, b) => b.size - a.size).map((c) => c.url);
    };
    // Galleries often link a small picture to the full one. "File:Lamp.jpg" is a page about a picture, though.
    const isPicture = (url) => /\/[^/:]+\.(jpe?g|png|gif|webp|avif|bmp|tiff?)$/i.test(url.split(/[?#]/)[0]);

    // A picture without a description is called what is written next to it: a caption, a heading or the first words of its card.
    const crowds = new WeakMap();
    const crowded = (box) => {
      if (!crowds.has(box)) crowds.set(box, box.querySelectorAll("img").length > 3);
      return crowds.get(box);
    };
    const nameOf = (el, box) => {
      if (counting || !everything) return "";
      const own = clean(["alt", "aria-label", "title"].map((a) => el.getAttribute(a)).find((words) => words?.trim()) || "");
      for (let up = 0; !own && box && box !== document.body && up < 6; up++, box = box.parentElement) {
        if (crowded(box)) break; // too far out: these words may be about another picture
        const words = clean(box.querySelector("figcaption,h1,h2,h3,h4,h5,h6")?.textContent || (box.innerText || "").split("\n").find((line) => line.trim()) || "");
        if (words) return words.slice(0, 90);
      }
      return own;
    };

    const full = {}, names = {}, shown = new Set(), inside = [];
    for (const img of all("img")) {
      const url = imageUrl(img), now = img.currentSrc || img.src;
      if (!url) {
        if (/^(data:image|blob:)/.test(now) && img.naturalWidth >= 24 && img.naturalHeight >= 24) inside.push([nameOf(img, img.parentElement), now]);
        continue;
      }
      if (!shown.has(url) && !clean(img.alt)) names[url] = nameOf(img, img.parentElement);
      shown.add(url);
      const sources = img.parentElement?.localName === "picture" ? [...img.parentElement.querySelectorAll("source")] : [];
      const sets = [...sources, img].flatMap((e) => ["srcset", "data-srcset", "data-lazy-srcset"].map((name) => sizes(e.getAttribute(name))));
      const link = within(img, "a[href]")?.href || "";
      const better = [isPicture(link) ? link : "", (sets.find((s) => s.includes(url)) || sets.findLast((s) => s.length) || [])[0]].filter((u) => u !== url && /^https?:/.test(u));
      if (better.length) full[url] = [...new Set(better)];
    }
    if (!everything) return { full, names, extra: [], stored: [] };

    const extra = new Map();
    const add = (u, about) => { const url = absolute(u); if (/^https?:/.test(url) && !shown.has(url) && !extra.has(url)) extra.set(url, clean(about || "")); };
    for (const video of all("video[poster]")) add(video.poster, video.getAttribute("aria-label") || video.title);
    for (const image of all("svg image")) add(image.href.baseVal, image.getAttribute("aria-label"));
    for (const el of all("*")) {
      const background = getComputedStyle(el).backgroundImage;
      if (!background.includes("url(")) continue;
      const { width, height } = el.getBoundingClientRect();
      if (width < 48 || height < 48) continue;
      const name = nameOf(el, el);
      for (const [, u] of background.matchAll(/url\("(.*?)"\)/g)) {
        names[absolute(u)] ||= name;
        add(u, name);
      }
    }
    if (counting) return { count: extra.size + new Set(inside.map(([, u]) => u)).size };

    const stored = [], known = new Set();
    let room = 40e6;
    for (const [about, from] of inside) {
      if (known.has(from) || room < 0) continue;
      known.add(from);
      try {
        const blob = from.startsWith("blob:") && await (await fetch(from)).blob();
        const contents = blob ? await new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob); }) : from;
        room -= contents.length;
        if (room > 0) stored.push([about, contents]);
      } catch { /* the page has already thrown this one away */ }
    }
    return { full, names, extra: [...extra].map(([url, about]) => [about, url]), stored };
  }
  const ask = async (tabId, ...args) => (await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: look, args })).map((r) => r.result).filter(Boolean);
  const count = async (tabId) => (await ask(tabId, true, true)).reduce((n, r) => n + r.count, 0);
  async function onPage(tabId, everything) {
    const found = await ask(tabId, everything, false);
    return { full: Object.assign({}, ...found.map((r) => r.full)), names: Object.assign({}, ...found.map((r) => r.names)), extra: found.flatMap((r) => r.extra), stored: found.flatMap((r) => r.stored) };
  }

  // ---------- in a result

  // Every picture once, with a name to save it under. loose ones come from the whole page, so icons are among them.
  function list(data) {
    const found = new Map();
    for (const s of data.sections) {
      const kinds = s.columns.map((_, c) => UI.kindOf(s, c)), words = kinds.indexOf("text");
      for (const row of s.rows) kinds.forEach((kind, c) => {
        if (kind === "image" && row[c] && !found.has(row[c])) found.set(row[c], { url: row[c], name: row[words] || "", loose: s.id === "images" });
      });
    }
    return [...found.values()];
  }

  // ---------- getting the files

  // Many websites give their pictures only to their own pages, so ask with the site's name, as the page itself does.
  // Chrome only gives this permission after the extension is reloaded, so do without it until then.
  async function from(page) {
    const rule = { id: 1, condition: { initiatorDomains: [chrome.runtime.id], resourceTypes: ["image", "xmlhttprequest"] }, action: { type: "modifyHeaders", requestHeaders: [{ header: "referer", operation: "set", value: /^https?:/.test(page) ? `${new URL(page).origin}/` : "" }] } };
    return chrome.declarativeNetRequest?.updateSessionRules({ removeRuleIds: [1], addRules: /^https?:/.test(page) ? [rule] : [] });
  }
  // How each kind of picture file begins. Websites often name the wrong type, so this decides.
  const SIGNS = {
    jpg: /^\xff\xd8\xff/, png: /^\x89PNG/, gif: /^GIF8/, webp: /^RIFF[^]{4}WEBP/, avif: /^[^]{4}ftypavi/, heic: /^[^]{4}ftyp(hei|mif1|msf1)/,
    bmp: /^BM/, ico: /^\0\0\x01\0/, tif: /^(II\*\0|MM\0\*)/, jxl: /^(\xff\x0a|\0\0\0\x0cJXL )/,
    svg: /^(\xef\xbb\xbf)?\s*(<\?xml[^>]*>\s*|<!--[^]*?-->\s*|<!doctype svg[^[>]*(\[[^\]]*\]\s*)?>\s*)*<svg[\s>]/i,
  };
  async function typeOf(blob) {
    const text = String.fromCharCode(...new Uint8Array(await blob.slice(0, 4000).arrayBuffer()));
    return Object.keys(SIGNS).find((type) => SIGNS[type].test(text)) || "";
  }
  // One picture: { blob, type }. Tries the biggest version first.
  async function get(url, { full, stored } = {}) {
    let why = null;
    for (const at of stored?.[url] ? [stored[url]] : [...(full?.[url] || []), url]) {
      try {
        const answer = await fetch(at, { credentials: "include", cache: "force-cache", signal: AbortSignal.any([stopper.signal, AbortSignal.timeout(25000)]) });
        const blob = answer.ok && await answer.blob(), type = blob && await typeOf(blob);
        if (type) return { blob, type };
        why = new Error(answer.ok ? "that isn't a picture" : `the website said no (${answer.status})`);
      } catch (e) {
        if (stopper.signal.aborted) throw e;
        why = e;
      }
    }
    throw why;
  }
  // Does the work for a few at a time, as a browser would.
  async function each(items, work, many = 6) {
    let next = 0;
    await Promise.all(Array.from({ length: Math.min(many, items.length) }, async () => { while (next < items.length && !stopper.signal.aborted) await work(items[next++]); }));
  }
  const open = (blob) => new Promise((resolve, reject) => {
    const img = new Image(), url = URL.createObjectURL(blob), after = (then) => () => { then(img); setTimeout(() => URL.revokeObjectURL(url), 1000); };
    img.onload = after(resolve);
    img.onerror = after(() => reject(new Error("Chrome can't show this kind of picture")));
    img.src = url;
  });
  // A smaller JPEG for the scrapbook, on the colour of the paper it goes on. The version that the page shows loads quickly,
  // so the biggest one, which can be many megabytes, is only used when that one is missing or tiny.
  async function small(url, data, most, paper) {
    const biggest = () => get(url, data), sizeOf = (img) => Math.max(img.naturalWidth, img.naturalHeight);
    let { blob, type } = await get(url, { stored: data.stored }).catch(biggest), img = await open(blob);
    if (type !== "svg" && sizeOf(img) < most / 2 && data.full?.[url]) img = await biggest().then((b) => open(b.blob)).catch(() => img);
    const width = img.naturalWidth || 300, height = img.naturalHeight || 300, scale = most / Math.max(width, height);
    const by = type === "svg" ? scale : Math.min(1, scale); // drawings stay sharp at any size
    const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * by)), Math.max(1, Math.round(height * by))), pen = canvas.getContext("2d");
    pen.fillStyle = paper;
    pen.fillRect(0, 0, canvas.width, canvas.height);
    pen.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas.convertToBlob({ type: "image/jpeg", quality: 0.86 });
  }

  // ---------- saving

  const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
  const checksum = (bytes) => { let c = -1; for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
  // The pictures are packed as they are, because they are already compressed.
  function zip(files) {
    const record = (size, fields) => {
      const view = new DataView(new ArrayBuffer(size));
      for (const [at, bytes, value] of fields) bytes === 4 ? view.setUint32(at, value, true) : view.setUint16(at, value, true);
      return view.buffer;
    };
    const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    const parts = [], directory = [];
    let offset = 0;
    for (const { path, blob, sum } of files) {
      const name = new TextEncoder().encode(path);
      // Shared by both headers: version, flags (UTF-8 names), method, time, date, checksum, sizes, name length.
      const common = (at) => [[at, 2, 20], [at + 2, 2, 0x800], [at + 4, 2, 0], [at + 6, 2, time], [at + 8, 2, date], [at + 10, 4, sum], [at + 14, 4, blob.size], [at + 18, 4, blob.size], [at + 22, 2, name.length]];
      directory.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, offset]]), name);
      parts.push(record(30, [[0, 4, 0x04034b50], ...common(4)]), name, blob);
      offset += 30 + name.length + blob.size;
    }
    const size = directory.reduce((n, p) => n + p.byteLength, 0);
    return new Blob([...parts, ...directory, record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, offset]])], { type: "application/zip" });
  }
  async function download(blob, filename) {
    const url = URL.createObjectURL(blob);
    await chrome.downloads.download({ url, filename });
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
  const lastPart = (url) => { try { return decodeURIComponent(new URL(url).pathname.split("/").pop()).replace(/\.\w{2,5}$/, ""); } catch { return ""; } };
  const nameOf = ({ name, url }) => Formats.base({ title: (name || lastPart(url)).slice(0, 60) }).replace(/^webscrap$/, "image");

  // Saves every picture of a result. report(done, total, bytes) is called for each one.
  // Returns { name, saved, tiny, lost, same, bytes, stopped }: how many were saved, were icons, wouldn't load, or were copies.
  async function save(data, report = () => {}) {
    stopper = new AbortController();
    const wanted = list(data), seen = new Set();
    if (!wanted.length) throw new Error("There are no images in this one.");
    await from(data.url);
    let done = 0, bytes = 0;
    const fetchOne = async (item) => {
      try {
        const { blob, type } = await get(item.url, data);
        const sum = checksum(new Uint8Array(await blob.arrayBuffer())), key = `${sum} ${blob.size}`; // the same for copies
        const { naturalWidth: width = 0, naturalHeight: height = 0 } = await open(blob).catch(() => ({}));
        Object.assign(item, { blob, type, sum, key, width, height });
        if (!seen.has(key)) { seen.add(key); bytes += blob.size; }
        report(++done, wanted.length, bytes);
        if (bytes > MOST_BYTES) stopper.abort();
      } catch { /* tried again below */ }
    };
    await each(wanted, fetchOne);
    // A busy website often gives the rest a moment later.
    const again = wanted.filter((item) => !item.blob);
    if (again.length && !stopper.signal.aborted) {
      await new Promise((r) => setTimeout(r, 1200));
      await each(again, fetchOne, 2);
    }
    const good = wanted.filter((item) => item.blob);
    if (!good.length) throw new Error(stopper.signal.aborted ? "Stopped before any images were saved." : "None of the images would load.");

    // Copies of the same picture are saved once, under the first name.
    const files = [], paths = new Map(), digits = Math.max(2, String(good.length).length);
    for (const item of good) {
      if (paths.has(item.key)) { item.path = paths.get(item.key); continue; }
      item.tiny = item.loose && Math.max(item.width, item.height) > 0 && Math.max(item.width, item.height) < TINY;
      item.path = `${item.tiny ? "tiny icons/" : ""}${String(files.length + 1).padStart(digits, "0")} ${nameOf(item)}.${item.type}`;
      paths.set(item.key, item.path);
      files.push(item);
    }
    const rows = wanted.map((item) => [item.path || "", item.name, String(item.width || ""), String(item.height || ""), item.url]);
    const text = new Blob([Formats.files({ title: "list", sections: [{ id: "list", columns: ["File", "Name", "Width", "Height", "Link"], rows }] }, "csv")[0].text], { type: "text/csv" });
    const name = `${Formats.base(data)} - images.zip`;
    await download(zip([...files, { path: "list.csv", blob: text, sum: checksum(new Uint8Array(await text.arrayBuffer())) }]), name);
    return { name, saved: files.length, tiny: files.filter((f) => f.tiny).length, lost: wanted.length - good.length, same: good.length - files.length, bytes, stopped: stopper.signal.aborted };
  }
  // Saves one picture by itself.
  async function saveOne(url, name, data) {
    stopper = new AbortController();
    const { blob, type } = await get(url, data), file = `${nameOf({ name, url })}.${type}`;
    await download(blob, file);
    return file;
  }

  return { onPage, count, list, from, get, small, each, save, saveOne, start: () => { stopper = new AbortController(); }, stop: () => stopper.abort(), stopped: () => stopper.signal.aborted };
})();
