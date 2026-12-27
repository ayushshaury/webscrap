// The data page: look through the latest result, narrow it down, then copy or save exactly what is shown.
const $ = (id) => document.getElementById(id);
const { el, icon, tag, color, plural, isUrl, kindOf, short } = UI;
const CHUNK = 100; // rows drawn at a time, so that big results open quickly

// "£1,204.50" is 1204.5, and "1.204,50 €" is too.
function numberIn(value) {
  let s = (value.match(/-?\d[\d.,\s\u00a0]*/)?.[0] || "").replace(/[\s\u00a0]+/g, "").replace(/[.,]+$/, "");
  const dot = s.lastIndexOf("."), comma = s.lastIndexOf(",");
  if (dot >= 0 && comma >= 0) s = dot > comma ? s.replaceAll(",", "") : s.replaceAll(".", "").replace(",", ".");
  else if (comma >= 0) s = /^-?\d{1,3}(,\d{2,3})*,\d{3}$/.test(s) ? s.replaceAll(",", "") : s.replace(",", ".");
  return parseFloat(s);
}

(async () => {
  const data = await Store.load().catch(() => null);
  const { prefs = {} } = await chrome.storage.local.get("prefs");
  if (!data) {
    document.body.dataset.state = "empty";
    $("card").dataset.mood = "sleep";
    $("title").textContent = "No haul yet";
    $("source").textContent = "Open a website, click the WebScrap icon and press Scrape it. Your data lands here.";
    return;
  }

  const parts = data.sections.map((s) => ({ s, kinds: s.columns.map((_, c) => kindOf(s, c)), query: "", sort: null, hidden: new Set(), layout: s.id === "images" ? "cards" : "table", words: [] }));
  let at = 0, format = prefs.format || "csv", order = [], opened = 0;
  const now = () => parts[at];
  const isText = (p) => p.s.id === "text";
  const hasImages = Images.list(data).length > 0;
  if (format === "images" && !hasImages) format = "csv";
  if (hasImages && data.sections.every((s) => s.id === "images") && format !== "pdf" && format !== "html") format = "images"; // like the panel does
  await Images.from(data.url).catch(() => {}); // for the photos on this page

  document.title = Formats.base(data); // Chrome suggests this as the PDF's file name.
  document.body.dataset.state = "ready";
  const rows = data.sections.reduce((n, s) => n + s.rows.length, 0);
  UI.roll($("number"), rows);
  $("unit").textContent = rows === 1 ? "row" : "rows";
  $("title").textContent = data.title || data.url;
  $("source").append(
    ...(data.url ? [el("a", { href: data.url, target: "_blank", rel: "noreferrer" }, data.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").slice(0, 90)), ", "] : []), // an image from the computer has no address
    `${new Date(data.scrapedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}`,
    { data: ", from the page's background data", python: ", by the Python backup", screen: ", read from the screen", image: ", read from an image" }[data.method] || "",
  );

  let fading = 0;
  // A short word in our letters, then what it is about.
  function toast(word, about = "", oops = false) {
    clearTimeout(fading);
    $("toast").replaceChildren(el("b", {}, word), about);
    $("toast").classList.toggle("oops", oops);
    $("toast").classList.remove("gone");
    fading = setTimeout(() => $("toast").classList.add("gone"), 3500 + 30 * about.length);
  }
  // For jobs with many images: shows how far it is, with a button to end it early. Nothing shows when there are none.
  function progress(word, end) {
    let place = null;
    return (done, total, bytes = 0) => {
      if (!place) {
        place = el("span", { ariaHidden: "true" });
        toast(word);
        clearTimeout(fading);
        $("toast").append(place, el("button", { type: "button", className: "button small", onclick: () => Images.stop() }, end));
      }
      place.textContent = `${done.toLocaleString()} of ${total.toLocaleString()}${bytes > 1e6 ? `, ${UI.size(bytes)}` : ""}`;
    };
  }

  // ---------- which rows and columns are shown

  function rowsOf(p) {
    const { rows } = p.s;
    let list = rows.map((_, i) => i);
    const words = p.query.toLowerCase().split(/\s+/).filter(Boolean);
    if (words.length) list = list.filter((i) => { p.words[i] ??= rows[i].join("\n").toLowerCase(); return words.every((w) => p.words[i].includes(w)); });
    if (p.sort) {
      const { c, down } = p.sort, value = p.kinds[c] === "number" ? (i) => numberIn(rows[i][c]) : (i) => rows[i][c];
      const compare = p.kinds[c] === "number" ? (a, b) => a - b : new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;
      const [full, empty] = [list.filter((i) => rows[i][c]), list.filter((i) => !rows[i][c])]; // empty cells stay at the end either way
      list = [...full.map((i) => [i, value(i)]).sort((a, b) => compare(a[1], b[1]) * (down ? -1 : 1)).map(([i]) => i), ...empty];
    }
    return list;
  }
  const columnsOf = (p) => p.s.columns.map((_, c) => c).filter((c) => !p.hidden.has(c));
  const shown = (p) => { const cols = columnsOf(p); return { ...p.s, layout: p.layout, kinds: cols.map((c) => p.kinds[c]), columns: cols.map((c) => p.s.columns[c]), rows: rowsOf(p).map((i) => cols.map((c) => p.s.rows[i][c])) }; };
  const everythingShown = () => ({ ...data, sections: parts.map(shown).filter((s) => s.rows.length && s.columns.length) });

  // ---------- drawing

  const link = (url, ...inside) => el("a", { href: url, target: "_blank", rel: "noreferrer", title: url }, ...inside);
  function picture(url, onFail) {
    const img = el("img", { alt: "", loading: "lazy", decoding: "async", referrerPolicy: "no-referrer" });
    img.onerror = () => onFail(img);
    img.src = data.stored?.[url] || url; // some are stored inside the page and have no address
    return img;
  }
  function cell(p, i, c) {
    const value = p.s.rows[i][c];
    if (!value) return "";
    if (p.kinds[c] === "image") {
      const img = picture(value, (img) => img.replaceWith(short(value)));
      return isUrl(value) ? link(value, img) : img;
    }
    if (isUrl(value)) return link(value, short(value));
    return p.kinds[c] === "number" ? value : el("span", { className: "clamp" }, value);
  }
  // Draws more rows each time the end comes into view.
  let watcher = null;
  function inChunks(holder, make) {
    let drawn = 0;
    const end = el("div");
    const more = () => {
      holder.append(...order.slice(drawn, drawn + CHUNK).map((i, n) => make(i, drawn + n)));
      drawn += CHUNK;
      mark();
      if (drawn >= order.length) { watcher?.disconnect(); end.remove(); }
    };
    $("view").append(end);
    watcher = new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && more(), { root: $("view"), rootMargin: "800px" });
    more();
    if (drawn < order.length) watcher.observe(end);
  }
  // Colours the words that were searched for, without changing the page.
  function mark() {
    if (!CSS.highlights) return;
    const words = now().query.toLowerCase().split(/\s+/).filter(Boolean), found = new Highlight();
    const walk = words.length ? document.createTreeWalker($("view"), NodeFilter.SHOW_TEXT) : null;
    while (walk?.nextNode() && found.size < 3000) {
      const node = walk.currentNode, text = node.data.toLowerCase();
      if (text.length !== node.data.length || node.parentElement.closest("th, .n")) continue;
      for (const w of words) for (let from = text.indexOf(w); from >= 0; from = text.indexOf(w, from + w.length)) {
        const range = new Range();
        range.setStart(node, from);
        range.setEnd(node, from + w.length);
        found.add(range);
      }
    }
    CSS.highlights.set("found", found);
  }

  function drawTable(p) {
    const cols = columnsOf(p);
    const head = el("tr", {}, el("th", { className: "n" }, el("span", { className: "unseen" }, "Row")), ...cols.map((c) => {
      const sorted = p.sort?.c === c;
      const th = el("th", { scope: "col", className: p.kinds[c] === "number" ? "number-cell" : "" }, el("button", { type: "button", title: "Sort", onclick: () => {
        p.sort = !sorted ? { c, down: false } : !p.sort.down ? { c, down: true } : null;
        draw();
        $("view").querySelectorAll("th button")[cols.indexOf(c)]?.focus();
      } }, p.s.columns[c], icon("down")));
      if (sorted) th.ariaSort = p.sort.down ? "descending" : "ascending";
      th.style.setProperty("--c", color(c));
      return th;
    }), el("td", { className: "rest" })); // takes the space that is left, so that columns stay close together
    const body = el("tbody");
    $("view").append(el("table", { className: cols.some((c) => p.kinds[c] === "image") ? "photos" : "" }, el("thead", {}, head), body));
    inChunks(body, (i, place) => el("tr", { onclick: (e) => { if (!e.target.closest("a, button") && getSelection().isCollapsed) openRow(place); } },
      el("td", { className: "n" }, el("button", { type: "button", ariaLabel: `Open row ${i + 1}`, onclick: () => openRow(place) }, (i + 1).toLocaleString())),
      ...cols.map((c) => el("td", { className: p.kinds[c] === "number" ? "number-cell" : "" }, cell(p, i, c))), el("td", { className: "rest" })));
  }
  function drawCards(p) {
    const cols = columnsOf(p), image = cols.find((c) => p.kinds[c] === "image");
    const words = cols.filter((c) => p.kinds[c] !== "image" && p.kinds[c] !== "link");
    const holder = el("div", { className: "cards" });
    $("view").append(holder);
    inChunks(holder, (i, place) => {
      const values = words.map((c) => p.s.rows[i][c]).filter(Boolean), photo = image !== undefined && p.s.rows[i][image];
      const polaroid = el("button", { type: "button", onclick: () => openRow(place) }, el("figure", {}, photo ? picture(photo, (img) => img.remove()) : null),
        el("b", {}, values[0] || `Row ${i + 1}`), ...values.slice(1, 4).map((v) => el("p", {}, v)));
      polaroid.style.setProperty("--c", color(i));
      return polaroid;
    });
  }
  function drawText(p) {
    // Formats.body escapes all page text. Its first two parts are the title and address, which the card already shows.
    const page = el("div", { innerHTML: Formats.body({ ...data, sections: [{ ...p.s, rows: order.map((i) => p.s.rows[i]) }] }) });
    page.querySelector("section > h2").remove();
    $("view").append(el("article", { className: "read" }, ...page.querySelector("section").childNodes));
    mark();
  }

  function draw() {
    const p = now(), total = p.s.rows.length, cols = columnsOf(p);
    order = rowsOf(p);
    watcher?.disconnect();
    $("view").replaceChildren();
    $("view").scrollTo(0, 0);
    $("folder").classList.toggle("dump", p.layout === "cards" && !isText(p) && order.length > 0);
    const fewer = order.length < total || p.hidden.size > 0;
    $("count").textContent = (order.length < total ? `${order.length.toLocaleString()} of ${plural(total, "row", "rows")}` : plural(total, "row", "rows")) +
      (p.hidden.size ? `, ${cols.length} of ${plural(p.s.columns.length, "column", "columns")}` : "") + (fewer && order.length ? ". Your file gets only these." : "");
    $("reset").hidden = !fewer && !p.sort;
    $("columns").hidden = isText(p);
    $("layout").hidden = isText(p) || !p.kinds.includes("image");
    $("layout").querySelectorAll("button").forEach((b) => { b.ariaPressed = String(b.dataset.layout === p.layout); });
    if (!order.length) {
      const clear = el("button", { type: "button", className: "button", onclick: () => { $("query").value = p.query = ""; draw(); $("query").focus(); } }, "Clear the search");
      $("view").append(el("div", { className: "nothing" }, UI.sticker("eyes"), el("p", {}, "No rows contain ", el("q", {}, p.query)), clear));
    } else if (isText(p)) drawText(p);
    else if (p.layout === "cards" && !$("layout").hidden) drawCards(p);
    else drawTable(p);
  }
  function drawColumns() {
    const p = now();
    $("columns").lastElementChild.replaceChildren(...p.s.columns.map((name, c) => {
      const box = el("input", { type: "checkbox", checked: !p.hidden.has(c) });
      box.onchange = () => {
        if (!box.checked && columnsOf(p).length === 1) { box.checked = true; toast("Hold up!", "Keep at least one column.", true); return; }
        box.checked ? p.hidden.delete(c) : p.hidden.add(c);
        draw();
      };
      return el("label", { className: "option" }, box, tag(name || `Column ${c + 1}`, c), icon("check"));
    }));
  }
  function open(i) {
    at = i;
    $("query").value = now().query;
    $("tabs").querySelectorAll("button").forEach((b, n) => { b.ariaSelected = String(n === i); b.tabIndex = n === i ? 0 : -1; });
    $("folder").style.setProperty("--c", color(i));
    drawColumns();
    draw();
  }

  // ---------- one row

  function openRow(place) {
    const p = now(), i = order[place];
    opened = place;
    $("rowTitle").textContent = `Row ${(i + 1).toLocaleString()}`;
    $("previous").disabled = place === 0;
    $("next").disabled = place === order.length - 1;
    $("rowFields").replaceChildren(...columnsOf(p).filter((c) => p.s.rows[i][c]).flatMap((c) => {
      const value = p.s.rows[i][c], isImage = p.kinds[c] === "image";
      return [el("dt", {}, tag(p.s.columns[c] || `Column ${c + 1}`, c)), el("dd", {}, isImage ? picture(value, (img) => img.remove()) : null, isUrl(value) ? link(value, value) : value, isImage ? saver(value, p.s.rows[i][Math.max(0, p.kinds.indexOf("text"))]) : null)];
    }));
    $("rowFields").scrollTo(0, 0);
    if (!$("row").open) $("row").showModal();
  }
  // Saves one image, in the biggest version the website has. The button says how it went, because the toast is behind the row.
  function saver(value, name) {
    const words = el("span", {}, "Save image"), button = el("button", { type: "button", className: "button small" }, icon("save"), words);
    button.onclick = async () => {
      button.disabled = true;
      words.textContent = "Saving…";
      words.textContent = await Images.saveOne(value, isUrl(name) ? "" : name, data).then(() => "Saved!", () => "It wouldn't load");
      button.disabled = false;
    };
    return button;
  }
  $("previous").onclick = () => openRow(opened - 1);
  $("next").onclick = () => openRow(opened + 1);
  $("close").onclick = () => $("row").close();
  $("row").onclick = (e) => { if (e.target === $("row")) $("row").close(); };
  $("row").onkeydown = (e) => {
    if (e.key === "ArrowLeft" && opened > 0) openRow(opened - 1);
    if (e.key === "ArrowRight" && opened < order.length - 1) openRow(opened + 1);
  };

  // ---------- saving and copying

  async function print(result) {
    const { html, css } = await Paper.make(result, progress("Sticking in the photos…", "Skip the rest"));
    $("print").innerHTML = html; // Paper escapes all page text.
    $("print").append(el("style", {}, css));
    const photos = [...$("print").querySelectorAll("img")];
    await Promise.all([document.fonts.ready, ...photos.map((img) => img.decode().catch(() => {}))]);
    toast("Almost!", 'Choose "Save as PDF" in the print window.');
    addEventListener("afterprint", () => { photos.forEach((img) => URL.revokeObjectURL(img.src)); $("print").replaceChildren(); }, { once: true });
    window.print();
  }
  async function saveImages(result) {
    if (!Images.list(result).length) return toast("No images here.", "Show the image column or clear the search first.", true);
    const { name, saved, lost, stopped } = await Images.save(result, progress("Grabbing images…", "Stop here"));
    toast("Secured!", `${plural(saved, "image is", "images are")} in ${name}.${lost && !stopped ? ` ${lost.toLocaleString()} wouldn't load, but list.csv has the links.` : ""}`);
  }
  const nameSave = (type) => $("save").lastElementChild.replaceChildren(el("i", {}, "Download "), UI.FORMATS[type][0]);
  let busy = false;
  async function save(type) {
    if (busy) return;
    format = type;
    nameSave(type);
    $("formats").open = false;
    const result = everythingShown();
    if (!result.sections.length) return toast("Nothing to save.", "Clear the search first.", true);
    busy = true;
    try {
      if (type === "pdf") await print(result);
      else if (type === "images") await saveImages(result);
      else toast("Secured!", `${await Store.download(result, type, progress("Sticking in the photos…", "Skip the rest"))} is in your downloads.`);
    } catch (e) { toast("That didn't save.", e.message, true); }
    busy = false;
  }
  async function copy(type) {
    $("copy").open = false;
    const part = shown(now());
    if (!part.rows.length) return toast("Nothing to copy.", "Clear the search first.", true);
    // Text starting with = @ + - could run as a formula when pasted into a sheet, so it gets a leading quote.
    const safe = (v) => { const s = String(v).replace(/\s*[\t\r\n]+\s*/g, " "); return /^[=@]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().,%-]+$/.test(s)) ? `'${s}` : s; };
    const text = type === "cells" ? [part.columns, ...part.rows].map((r) => r.map(safe).join("\t")).join("\n") : Formats.files({ ...data, sections: [part] }, type)[0].text;
    try { await navigator.clipboard.writeText(text); toast("Copied!", `${plural(part.rows.length, "row", "rows")}, ready to paste.`); } catch { toast("Chrome said no.", "Click the page and try copying again.", true); }
  }

  // ---------- controls

  if (parts.length > 1) {
    $("tabs").hidden = false;
    $("tabs").append(...parts.map(({ s }, i) => el("button", { type: "button", role: "tab", title: s.title, onclick: () => open(i) }, s.title, el("span", {}, ` ${s.rows.length.toLocaleString()}`))));
    [...$("tabs").children].forEach((b, i) => b.style.setProperty("--c", color(i)));
    $("tabs").onkeydown = (e) => {
      const to = { ArrowRight: at + 1, ArrowLeft: at - 1, Home: 0, End: parts.length - 1 }[e.key];
      if (to === undefined || !parts[to]) return;
      e.preventDefault();
      open(to);
      $("tabs").children[to].focus();
      $("tabs").children[to].scrollIntoView({ inline: "nearest", block: "nearest" });
    };
  }
  let typing = 0;
  $("query").oninput = () => { clearTimeout(typing); typing = setTimeout(() => { now().query = $("query").value.trim(); draw(); }, 120); };
  addEventListener("keydown", (e) => { if (e.key === "/" && !e.target.matches("input, textarea, select") && !$("row").open) { e.preventDefault(); $("query").focus(); } });
  $("reset").onclick = () => { Object.assign(now(), { query: "", sort: null }); now().hidden.clear(); $("query").value = ""; drawColumns(); draw(); };
  $("layout").onclick = (e) => { const to = e.target.closest("button")?.dataset.layout; if (to) { now().layout = to; draw(); } };
  const COPIES = [["cells", "Excel or Sheets", "Paste it straight into cells"], ["md", "Markdown", "For notes and AI chats"], ["json", "JSON", "For the coders"]];
  $("copy").lastElementChild.append(...COPIES.map(([type, name, about], i) => {
    const option = el("button", { type: "button", className: "option", onclick: () => copy(type) }, tag(name, i + 1), el("small", {}, about));
    option.dataset.copy = type;
    return option;
  }));
  $("copy").querySelector("summary").append(icon("down"));
  $("columns").querySelector("summary").append(icon("down"));
  $("formats").querySelector("summary").append(icon("down"));
  $("formats").lastElementChild.append(...Object.entries(UI.FORMATS).map(([value, [name, about]], i) => el("button", { type: "button", className: "option", hidden: value === "images" && !hasImages, onclick: () => save(value) }, tag(name, i + 1), el("small", {}, about))));
  nameSave(format);
  $("save").onclick = () => save(format);
  open(0);

  // Print once when opened for a PDF, not again on reload.
  if (new URLSearchParams(location.search).has("print") && !sessionStorage.printed) {
    sessionStorage.printed = "1";
    setTimeout(() => save("pdf"), 100);
  }
})();
