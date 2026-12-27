const $ = (id) => document.getElementById(id);
const { el, svg, icon, tag, color, plural } = UI;
const boxes = [...document.querySelectorAll("#types input")];
const NAMES = { items: "items", tables: "tables", text: "text", headings: "headings", links: "links", images: "images", contacts: "emails or phones", details: "page details", data: "background data", screen: "text in images", custom: "picked data" };
const COUNTED = { items: ["item", "items"], tables: ["table", "tables"], text: ["word", "words"], headings: ["heading", "headings"], links: ["link", "links"], images: ["image", "images"], contacts: ["email or phone", "emails and phones"] };
const STEPS = { page: "Read the page", data: "Check its background data", python: "Use the Python backup", screen: "Read the words on screen", images: "Grab the images" };
// What the page itself is asking for, before any scraping.
const TROUBLE = {
  check: ["It wants proof you're human", "Do the check on the page first, then come back."],
  signin: ["It wants you to sign in", "Do that on the page first, then come back."],
  pdf: ["That's a PDF, bestie", "Not a web page, so save it with Chrome's download button."],
  refused: ["We got ghosted", "The site refused to show this page, so there's nothing to scrape."],
};
// Errors in the character's own words. Screen readers hear the full message.
const OOPS = [
  [/^None of the methods/, "Tried everything. No luck.", "Every way of reading this page came back empty."],
  [/^Stopped before any images/, "Okay, I stopped", "No images were saved. Your haul still has the links."],
  [/^Stopped/, "Okay, I stopped", "Nothing was found before that, so nothing was saved."],
  [/^No .+ found on this page/, "It's giving empty", null],
  [/^None of the images/, "The images said no", "The website wouldn't hand them over. Your haul still has the links."],
];

let tab = null, host = "", fields = [], lists = [], listAt = 0, wanted = "";
let running = false, stopping = false, picking = false, backupReady = false, touched = false;
let choosing = false; // whether the next click on the page chooses an image to read
let ours = false; // whether the open tab is the data page
let seen = null; // what the last look at the page found
let steps = [];
let usual = "", choseFormat = false; // the file type to go back to when "Save as" followed the Images tile, and whether the user chose one here

const radio = (name) => document.querySelector(`input[name=${name}]:checked`)?.value;
const chosenTypes = () => [...(fields.length ? ["custom"] : []), ...boxes.filter((b) => b.checked).map((b) => b.value)];
const screenNow = () => document.body.dataset.screen;

function show(screen) {
  document.body.dataset.screen = screen;
  notice("");
  scrollTo(0, 0);
}
// Screen readers hear this. Everyone else sees the card and the steps.
const say = (...lines) => { $("status").textContent = lines.filter(Boolean).join(" "); };
function notice(text) {
  $("notice").textContent = text;
  $("notice").hidden = !text;
  if (text) say(text);
}

// ---------- the card at the top: a number, what it counts, a line below, and the face's mood

// progress: 0 to 100, or -1 when it isn't known.
function card({ mood, number = null, label, line = "", progress = null }) {
  $("card").dataset.mood = mood;
  UI.roll($("number"), number);
  $("label").textContent = label;
  $("line").textContent = line;
  $("bar").hidden = progress === null;
  $("bar").classList.toggle("guess", progress === -1);
  $("bar").firstChild.style.width = progress > 0 ? `${progress}%` : "";
}
function greet() {
  if (screenNow() !== "setup") return;
  if (ours) return card({ mood: "happy", label: "That's your haul!", line: "Go back to a website to grab more." });
  if (!tab) return card({ mood: "sleep", label: "Wake me up with a website", line: "Open one to start. I can't scrape Chrome's own pages." });
  if (choosing) return card({ mood: "look", label: "Click an image", line: "On the page, click the pic you want the words from. Esc to stop." });
  if (picking) return card({ mood: "look", number: fields.length || null, label: !fields.length ? "Click what you want" : fields.length === 1 ? "column snipped" : "columns snipped", line: fields.length ? "Click something else to add a column. Press Esc when you're done." : "On the page, click a name, a price or a photo." });
  if (!seen) return card({ mood: "look", label: "Scoping it out…", line: host });
  if (!seen.ok) return card({ mood: "sad", label: "Chrome won't let me in", line: backupReady ? "Press Scrape it to try the Python backup." : "Extensions aren't allowed to read this page." });
  if (TROUBLE[seen.state]) return card({ mood: "sad", label: TROUBLE[seen.state][0], line: TROUBLE[seen.state][1] });
  const picked = Math.max(0, ...seen.fields);
  if (picked) return card({ mood: "idle", number: picked, label: picked === 1 ? "row lined up" : "rows lined up", line: host });
  const count = (type) => (type === "items" ? lists[listAt]?.count : seen.counts[type]) || 0;
  const type = [...chosenTypes(), seen.suggest, ...Object.keys(COUNTED)].find(count);
  if (!type) return card({ mood: "idle", label: "It's giving empty", line: `Nothing found on ${host} yet.` });
  card({ mood: "idle", number: count(type), label: `${COUNTED[type][count(type) === 1 ? 0 : 1]} spotted`, line: host });
}

// ---------- remembering choices, per site

const saveSite = () => chrome.storage.local.set({ [`site:${host}`]: { fields, types: boxes.filter((b) => b.checked).map((b) => b.value) } });
const savePrefs = () => chrome.storage.local.set({ prefs: { format: usual || radio("format"), reach: radio("reach"), maxPages: +$("maxPages").value || 10 } });

let drawnFields = 0;
function drawFields(counts = []) {
  $("fields").replaceChildren(...fields.map((f, i) => {
    const name = el("input", { type: "text", value: f.name, title: f.selector, ariaLabel: `Name of pick ${i + 1}` });
    name.oninput = () => { f.name = name.value; saveSite(); };
    const mode = el("select", { ariaLabel: `What to take from ${f.name}` });
    for (const [value, text] of [["text", "Text"], ["link", "Link"], ["image", "Image"]]) mode.add(new Option(text, value, false, f.mode === value));
    mode.onchange = () => { f.mode = mode.value; saveSite(); };
    const remove = el("button", { type: "button", ariaLabel: `Remove ${f.name}` }, icon("close"));
    remove.onclick = () => { fields.splice(i, 1); saveSite(); drawFields(); showPicks(); look(); };
    const strip = el("div", { className: "field" }, name, mode, el("output", {}, (counts[i] ?? "").toLocaleString()), remove);
    strip.style.setProperty("--c", color(i));
    // Only new ones land with a bounce.
    if (i < drawnFields) strip.style.animation = "none";
    return strip;
  }));
  drawnFields = fields.length;
}
function drawList() {
  const list = lists[listAt];
  $("list").hidden = !list || !boxes[0].checked;
  if (list) $("sample").textContent = `Starts with "${list.sample}"`;
  $("other").hidden = lists.length < 2;
  $("items").querySelector("output").textContent = list ? `${list.count.toLocaleString()} found` : "";
}

// ---------- looking at the open tab

async function refresh() {
  if (running) return;
  const [now] = await chrome.tabs.query({ active: true, currentWindow: true });
  const usable = /^(https?|file):/.test(now?.url || "");
  const before = host;
  ours = !!now?.url?.startsWith(chrome.runtime.getURL(""));
  if (!usable && screenNow() === "done") return; // the receipt stays until there is a website to scrape
  tab = usable ? now : null;
  host = usable ? new URL(now.url).host || "This file" : "";
  $("scrape").disabled = $("pick").disabled = $("readPage").disabled = $("useBackup").disabled = !usable;
  if (host !== before || !usable) {
    show("setup");
    wanted = "";
    touched = choseFormat = false;
    seen = null;
    greet();
    const saved = usable ? (await chrome.storage.local.get(`site:${host}`))[`site:${host}`] : null;
    fields = saved?.fields || [];
    boxes.forEach((b) => (b.checked = !!saved?.types.includes(b.value)));
    drawFields();
    await look(!saved);
  } else await look();
}
let looking = 0;
async function look(suggest = false, again = 3) {
  const turn = ++looking;
  let found = [], more = 0;
  if (tab) {
    try {
      await Scraper.inject(tab.id);
      const extra = Promise.race([Images.count(tab.id), new Promise((r) => setTimeout(r, 4000, 0))]).catch(() => 0);
      found = (await Scraper.ask(tab.id, "scan", [fields])).sort((a, b) => a.frameId - b.frameId).map((r) => r.value);
      more = await extra;
    } catch { /* counts are a convenience, so go on without them */ }
  }
  if (turn !== looking || running) return;
  lists = found.find((f) => f.lists.length)?.lists || [];
  listAt = Math.max(0, lists.findIndex((l) => l.key === wanted));
  const total = (type) => found.reduce((n, f) => n + (f.counts[type] || 0), 0);
  seen = {
    ok: found.length > 0, state: found[0]?.state, suggest: found[0]?.suggest,
    counts: Object.fromEntries(Object.keys(COUNTED).map((type) => [type, total(type)])),
    fields: fields.map((_, i) => found.reduce((n, f) => n + (f.fields[i] || 0), 0)),
  };
  seen.counts.images += more;
  for (const box of boxes) {
    const output = box.closest("label").querySelector("output"), n = seen.counts[box.value];
    if (output && box.value !== "items") output.textContent = n ? `${n.toLocaleString()} ${box.value === "text" ? plural(n, "word", "words").split(" ").pop() : "found"}` : seen.ok ? "None found" : "";
  }
  if (suggest && !touched && found[0]) boxes.forEach((b) => (b.checked = b.value === found[0].suggest));
  drawList();
  drawFields(seen.fields);
  followImages();
  greet();
  // Some sites show their content a little after the page has opened, so look again.
  if (again && tab && (found[0]?.counts.text || 0) < 100) setTimeout(() => turn === looking && look(suggest, again - 1), 1500);
}
let timer = 0;
const refreshSoon = (ms = 300) => { clearTimeout(timer); timer = setTimeout(refresh, ms); };

// ---------- picking data on the page

async function inPicker(name, args = []) {
  const target = { tabId: tab.id, allFrames: true };
  await chrome.scripting.executeScript({ target, files: ["engine.js", "picker.js"] });
  await chrome.scripting.executeScript({ target, func: (n, a) => globalThis.__webscrapPicker?.[n](...a), args: [name, args] });
}
// Websites can't read the extension's files, so the page gets our letters from here.
const letters = fetch("fonts/scrappy-black.woff2").then((r) => r.arrayBuffer()).then((b) => btoa(String.fromCharCode(...new Uint8Array(b)))).catch(() => "");
// Every column in its own colour, and the colour of the next one.
const picks = () => [fields.map((f, i) => ({ selector: f.selector, name: f.name, color: color(i) })), color(fields.length)];
const showPicks = () => { if (picking) inPicker("marks", picks()).catch(() => {}); };
async function setPicking(on) {
  if (on === picking) return;
  notice("");
  try { await inPicker(on ? "start" : "stop", on ? [...picks(), await letters] : []); picking = on; } catch {
    picking = false;
    if (on) notice("Chrome doesn't let me snip on this page.");
  }
  $("pick").lastElementChild.textContent = picking ? "Done snipping" : "Snip from page";
  // While picking, only the picks show, right below the card.
  document.body.classList.toggle("picking", picking);
  if (picking) scrollTo(0, 0); else $("pick").scrollIntoView({ block: "center" });
  greet();
}
chrome.runtime.onMessage.addListener((message, sender) => {
  if (!picking || sender.tab?.id !== tab?.id) return;
  if (message.type === "pick-end") setPicking(false);
  if (message.type === "picked" && !fields.some((f) => f.selector === message.field.selector)) {
    const taken = fields.map((f) => f.name);
    let name = message.field.name || `Field ${fields.length + 1}`;
    for (let i = 2, first = name; taken.includes(name); i++) name = `${first} ${i}`;
    fields.push({ ...message.field, name });
    if (fields.length === 1) boxes.forEach((b) => (b.checked = false)); // picking replaces the automatic choice
    touched = true;
    saveSite();
    showPicks();
    look();
  }
});

// ---------- scraping

// Each way of reading the page is a step. Later ones only run when the earlier ones find nothing.
function drawSteps() {
  const words = { waiting: "Only if we need it", active: "On it", done: "Done", skipped: "Skipped" };
  const icons = { done: "check", failed: "close" };
  $("steps").replaceChildren(...steps.map((s, i) => {
    const mark = icons[s.state] ? icon(icons[s.state]) : null, images = s.id === "images";
    mark?.classList.add("mark");
    const item = el("li", {}, el("span", { className: "plan", ariaLabel: images ? "Then" : `Plan ${"ABCD"[i]}` }, images ? icon("images") : "ABCD"[i], mark), el("b", {}, STEPS[s.id]),
      el("small", {}, s.why || (s.id === "python" && s.state === "waiting" && !backupReady ? "Not set up yet" : words[s.state])));
    item.dataset.state = s.state;
    return item;
  }));
}
function onReport(text, id, why) {
  const at = steps.findIndex((s) => s.id === id);
  if (at >= 0 && (why || steps[at].state !== "active")) {
    steps.slice(0, at).forEach((s) => { s.state = { waiting: "skipped", active: "done" }[s.state] || s.state; });
    Object.assign(steps[at], why ? { state: "failed", why: why[0].toUpperCase() + why.slice(1) } : { state: "active" });
    drawSteps();
    if (!why) say(`${STEPS[id]}.`);
  }
  if (!text || stopping) return;
  // "Reading the page: 170 rows, scrolling 40%" becomes the number, the line and the bar.
  const count = /[:,] ([\d.,'’\s\u00a0\u202f]+) rows/;
  const rows = +(text.match(count)?.[1].replace(/\D/g, "") || 0);
  const percent = text.match(/scrolling (\d+)%/)?.[1];
  card({ mood: "work", number: rows || null, label: rows ? (rows === 1 ? "row so far" : "rows so far") : "On it!", line: text.replace(count, ""), progress: percent ? +percent : -1 });
}

async function scrape(work, ids) {
  $("words").hidden = true;
  await setPicking(false);
  running = true;
  stopping = false;
  steps = ids.map((id) => ({ id, state: "waiting" }));
  drawSteps();
  $("run").hidden = false;
  show("run");
  card({ mood: "work", label: "On it!", line: host, progress: -1 });
  try {
    await finish(await work({
      types: chosenTypes(), fields, listKey: lists[listAt]?.weak || wanted ? lists[listAt]?.key || "" : "",
      reach: radio("reach"), maxPages: Math.min(500, Math.max(2, +$("maxPages").value || 10)),
    }, onReport));
  } catch (e) {
    fail(e.message, e.tried);
  }
  running = false;
  refreshSoon(1500);
}
function start() {
  if (!chosenTypes().length) { notice("Choose something to grab first."); return; }
  const types = chosenTypes();
  const ids = types.every((t) => t === "screen") ? ["screen"] : ["page", "data", "python", "screen"].filter((id) => id !== "data" || !types.includes("data"));
  scrape((options, report) => Scraper.run(tab, options, report), ids);
}
function startBackup() {
  if (!chosenTypes().length) { notice("Choose something to grab first."); return; }
  scrape((options, report) => Scraper.runPython(tab, options, report), ["python"]);
}

function fail(message, tried = [], offerBackup = false) {
  const [first, ...rest] = message.split(/(?<=[.!?])\s+/);
  const [, label = first.replace(/\.$/, ""), line = rest.join(" ")] = OOPS.find(([kind]) => kind.test(message)) || [];
  $("run").hidden = !tried.length;
  show("failed");
  const more = !backupReady && tried.length ? "Setting up the Python backup gives me two more ways to try." : "";
  card({ mood: "sad", label, line: more || (line ?? message) });
  say(message, ...tried);
  $("retry").textContent = offerBackup ? "Use the Python backup" : "Try again";
  $("retry").onclick = offerBackup ? startBackup : start;
}
async function finish(data) {
  const missing = (data.missing || []).map((t) => NAMES[t]).join(", ");
  if (!data.sections.length) {
    fail(`No ${missing} found on this page. ${backupReady ? "The Python backup may find more." : "Choose something else, or snip it yourself."}`, [], backupReady && data.method === "page");
    return;
  }
  await Store.save(data);
  $("last").hidden = false;
  const rows = data.sections.reduce((n, s) => n + s.rows.length, 0), images = Images.list(data).length;
  const format = radio("format");
  let label = rows === 1 ? "row secured" : "rows secured", line, saved, zip = null;
  if (format === "images") {
    if (images) zip = await grabImages(data);
    label = rows === 1 ? "row ready" : "rows ready";
    line = "No images in this one, so there's no file yet. See the haul to save it another way.";
    saved = `${plural(rows, "row", "rows")} ready. ${line}`;
  } else if (format === "pdf") {
    await chrome.tabs.create({ url: chrome.runtime.getURL("results.html?print=1") });
    label = rows === 1 ? "row ready" : "rows ready";
    line = 'Choose "Save as PDF" in the print window.';
    saved = `${plural(rows, "row", "rows")} ready. ${line}`;
  } else {
    const file = await Store.download(data, format, countUp("photo stuck in", "photos stuck in"));
    line = file;
    saved = `Saved ${plural(rows, "row", "rows")} to ${file}.`;
  }
  const how = { data: "The page itself was unreadable, so this came from its background data.", python: "Collected by the Python backup.", screen: "Read from the screen, so check it for mistakes." }[data.method];
  const notes = [how, ...(data.notes || []), missing && `Not found: ${missing}.`].filter(Boolean);
  $("grab").hidden = !images || !!zip;
  $("grab").lastElementChild.textContent = images === 1 ? "Save the image too" : `Save the ${images.toLocaleString()} images too`;
  celebrate({ data, zip, number: rows, label, line, saved, notes });
}
function celebrate({ data, zip, number, label, line, saved, notes }) {
  if (zip) {
    [number, label, line] = [zip.saved, zip.saved === 1 ? "image secured" : "images secured", zip.name];
    saved = `Saved ${plural(zip.saved, "image", "images")} to ${zip.name}.`;
    notes = [...notes, zip.stopped && "Stopped early, so this isn't all of them.", zip.lost && !zip.stopped && `${plural(zip.lost, "image", "images")} wouldn't load. The links are in list.csv, inside the ZIP.`,
      zip.same && (zip.same === 1 ? "1 was a copy of another one, so I saved it once." : `${zip.same.toLocaleString()} were copies of others, so I saved those once.`), zip.tiny && `${zip.tiny.toLocaleString()} ${zip.tiny === 1 ? "looks like an icon, so it's" : "look like icons, so they're"} in the "tiny icons" folder.`].filter(Boolean);
  }
  $("notes").replaceChildren(...notes.map((text) => el("li", {}, text)));
  $("peek").replaceChildren(receipt(data, data.sections.reduce((n, s) => n + s.rows.length, 0), zip));
  show("done");
  card({ mood: "happy", number, label, line });
  UI.party($("card"));
  say(saved, ...notes);
}

// ---------- the pictures themselves

// Shows on the card how many are done, until Stop is pressed.
const countUp = (one, many) => (done, total, bytes = 0) => { if (!stopping) card({ mood: "work", number: done, label: done === 1 ? one : many, line: `of ${total.toLocaleString()}${bytes > 1e6 ? `, ${UI.size(bytes)} so far` : ""}`, progress: (100 * done) / total }); };
// Saves the pictures of a result in a ZIP, as the last step of a scrape or by themselves afterwards.
async function grabImages(data) {
  stopping = false;
  steps = [...steps.filter((s) => s.state !== "waiting" && s.id !== "images").map((s) => (s.state === "active" ? { ...s, state: "done" } : s)), { id: "images", state: "active" }];
  drawSteps();
  $("run").hidden = false;
  show("run");
  say(`${STEPS.images}.`);
  card({ mood: "work", label: "Grabbing images", line: host, progress: 0 });
  return Images.save(data, countUp("image so far", "images so far"));
}
$("grab").onclick = async () => {
  if (running) return;
  running = true;
  try {
    const data = await Store.load(), zip = await grabImages(data);
    $("grab").hidden = true;
    celebrate({ data, zip, notes: [] });
  } catch (e) { fail(e.message); }
  running = false;
  refreshSoon(1500);
};
// Choosing only images means wanting the pictures themselves, so "Save as" follows. It goes back when that changes.
function followImages() {
  const only = chosenTypes().join() === "images", now = radio("format");
  if (only === !!usual || (only && (choseFormat || now === "images"))) return;
  setFormat(only ? "images" : usual);
  usual = only ? now : "";
  if (screenNow() === "setup") $("formats").querySelector("summary").animate([{ rotate: "0deg" }, { rotate: "-5deg" }, { rotate: "4deg" }, { rotate: "0deg" }], 420);
}
// The first rows, so it's clear at once whether the right data was collected, and how much there is of everything.
function receipt({ sections, title, url, scrapedAt, method }, rows, zip) {
  const s = sections[0], some = s.rows.slice(0, 50), top = s.rows.slice(0, 5);
  // Shows up to three columns that say something: no links, and not the same value all the way down.
  const columns = s.columns.map((name, i) => ({ name, i, filled: some.filter((r) => r[i]).length, link: some.some((r) => /^https?:\/\//.test(r[i])), same: some.length > 1 && some.every((r) => r[i] === some[0][i]) }));
  const best = columns.filter((c) => !c.link && !c.same && c.filled > some.length / 2).slice(0, 3);
  const chosen = best.length ? best : columns.slice(0, 1);
  const last = chosen.length - 1, short = last > 0 && top.every((r) => r[chosen[last].i].length <= 16);
  const row = (tag, cells) => el("tr", {}, ...cells.map((text, i) => el(tag, { title: text, className: short && i === last ? "end" : "" }, text)));
  // Longer values get wider columns, but not by as much as they are longer.
  const sizes = chosen.map((c) => Math.sqrt(Math.min(40, Math.max(c.name.length, 4, ...top.map((r) => r[c.i].length)))));
  const head = row("th", chosen.map((c) => c.name));
  [...head.cells].forEach((cell, i) => { cell.style.width = `${(100 * sizes[i]) / sizes.reduce((a, b) => a + b)}%`; });
  const line = (name, value) => el("div", {}, el("dt", {}, name), el("dd", {}, value));
  const total = line("Total", plural(rows, "row", "rows"));
  total.className = "total";
  return el("div", { className: "slip" },
    el("h2", {}, "Your haul"),
    el("p", { className: "where" }, title || url, el("br"), new Date(scrapedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })),
    el("table", {}, el("thead", {}, head), el("tbody", {}, ...top.map((r) => row("td", chosen.map((c) => r[c.i]))))),
    el("dl", {}, ...sections.map((x) => line(x.title, x.id === "text" ? plural(x.rows.length, "line", "lines") : `${x.rows.length.toLocaleString()} × ${plural(x.columns.length, "column", "columns")}`)),
      ...(zip ? [line("In the ZIP", `${plural(zip.saved, "image", "images")}, ${UI.size(zip.bytes)}`)] : []),
      total, line("Served by", { page: "the page itself", data: "background data", python: "the Python backup", screen: "words on screen", image: "words in an image" }[method])),
    bars(title + url), el("p", { className: "bye" }, "Thanks 4 scraping ♥"));
}
// Just for looks: bars that are different for every page.
function bars(text) {
  let x = 0;
  const lines = [...text.repeat(9).slice(0, 62)].map((c) => {
    const wide = 1 + (c.codePointAt(0) % 4), bar = svg("rect", { x, y: 0, width: wide, height: 40 });
    x += wide + 1 + (c.codePointAt(0) % 3);
    return bar;
  });
  return svg("svg", { class: "bars", viewBox: `0 0 ${x - 1} 40`, preserveAspectRatio: "none", fill: "#0d1136", "aria-hidden": "true" }, ...lines);
}

$("scrape").onclick = start;
$("useBackup").onclick = startBackup;
$("stop").onclick = () => {
  stopping = true;
  $("label").textContent = "Wrapping up…";
  $("line").textContent = "I'm keeping what we've got so far.";
  Scraper.stop();
  Images.stop();
};
document.querySelectorAll("[data-back]").forEach((b) => (b.onclick = () => { show("setup"); greet(); refresh(); }));
$("view").onclick = $("last").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("results.html") });
$("pick").onclick = () => setPicking(!picking);
$("show").onclick = async () => inPicker("showList", [lists[listAt].key, await letters]).catch(() => {});
$("other").onclick = () => { listAt = (listAt + 1) % lists.length; wanted = lists[listAt].key; drawList(); greet(); $("show").click(); };
$("bar").firstChild.append(UI.scissors());
boxes.forEach((b, i) => {
  b.closest(".tile").style.setProperty("--c", color(i));
  b.after(el("span", { className: "badge" }, icon(b.value)));
  b.closest("label").append(el("span", { className: "tick" }, icon("check")));
  b.onchange = () => { touched = true; notice(""); saveSite(); drawList(); followImages(); greet(); };
});

$("reach").onchange = savePrefs;
const turnPages = (by) => { $("maxPages").value = Math.min(500, Math.max(2, (+$("maxPages").value || 10) + by)); savePrefs(); };
$("fewer").onclick = () => turnPages(-1);
$("more").onclick = () => turnPages(1);
$("form").onsubmit = (e) => e.preventDefault();

$("formats").lastElementChild.append(...Object.entries(UI.FORMATS).map(([value, [name, about]], i) =>
  el("label", { className: "option" }, el("input", { type: "radio", name: "format", value }), tag(name, i + 1), el("small", {}, about), icon("check"))));
$("formats").querySelector("summary").append(icon("down"));
const nameFormat = () => { $("format").textContent = UI.FORMATS[radio("format")][0]; };
const setFormat = (value) => { document.querySelector(`input[name=format][value=${value}]`).checked = true; nameFormat(); };
$("formats").onchange = () => { choseFormat = true; usual = ""; nameFormat(); savePrefs(); };
$("formats").onclick = (e) => { if (e.target.matches("input") && e.detail) $("formats").open = false; }; // not when moving through the choices with the arrow keys

async function checkBackup() {
  backupReady = await Helper.isReady();
  $("backup").textContent = backupReady
    ? "Ready. It jumps in by itself when I can't read a page."
    : "Not set up yet. Open the webscrap-python folder and double-click install.bat once.";
  $("backup").classList.toggle("ready", backupReady);
  $("useBackup").hidden = !backupReady;
  $("recheck").hidden = backupReady;
}
$("recheck").onclick = checkBackup;

chrome.tabs.onActivated.addListener(() => { if (!running) { setPicking(false); refreshSoon(); } });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id !== tab?.id && tab) return;
  if (change.status === "loading" && !running) { notice(""); setPicking(false); }
  if (change.status === "complete" || change.url) refreshSoon(700);
});

(async () => {
  const { prefs = {} } = await chrome.storage.local.get("prefs");
  setFormat(prefs.format || "csv");
  document.querySelector(`input[name=reach][value=${prefs.reach || "page"}]`).checked = true;
  $("maxPages").value = prefs.maxPages || 10;
  checkBackup();
  Store.load().then((data) => { $("last").hidden = !data; }, () => {});
  await refresh();
})();
