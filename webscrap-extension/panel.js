const $ = (id) => document.getElementById(id);
const boxes = [...document.querySelectorAll("#types input")];
const NAMES = { items: "items", tables: "tables", text: "text", headings: "headings", links: "links", images: "image links", contacts: "emails or phones", details: "page details", data: "background data", screen: "text in images", custom: "picked data" };

let tab = null, host = "", fields = [], lists = [], listAt = 0, wanted = "";
let running = false, picking = false, backupReady = false, touched = false;

const radio = (name) => document.querySelector(`input[name=${name}]:checked`)?.value;
const chosenTypes = () => [...(fields.length ? ["custom"] : []), ...boxes.filter((b) => b.checked).map((b) => b.value)];

function say(message, bad = false, details = []) {
  const lines = [].concat(message).filter(Boolean).map((text) => Object.assign(document.createElement("p"), { textContent: text }));
  if (details.length) {
    const list = document.createElement("ul");
    list.append(...details.map((text) => Object.assign(document.createElement("li"), { textContent: text })));
    lines.push(list);
  }
  $("status").replaceChildren(...lines);
  $("status").classList.toggle("bad", bad);
}

// ---------- remembering choices, per site

const saveSite = () => chrome.storage.local.set({ [`site:${host}`]: { fields, types: boxes.filter((b) => b.checked).map((b) => b.value) } });
const savePrefs = () => chrome.storage.local.set({ prefs: { format: radio("format"), reach: radio("reach"), maxPages: +$("maxPages").value || 10 } });

function drawFields(counts = []) {
  $("fields").replaceChildren(...fields.map((f, i) => {
    const row = document.createElement("div");
    row.className = "field";
    const name = Object.assign(document.createElement("input"), { type: "text", value: f.name, title: f.selector });
    name.setAttribute("aria-label", `Name of pick ${i + 1}`);
    name.oninput = () => { f.name = name.value; saveSite(); };
    const mode = document.createElement("select");
    mode.setAttribute("aria-label", `What to take from ${f.name}`);
    for (const [value, text] of [["text", "Text"], ["link", "Link"], ["image", "Image"]]) mode.add(new Option(text, value, false, f.mode === value));
    mode.onchange = () => { f.mode = mode.value; saveSite(); };
    const count = Object.assign(document.createElement("output"), { textContent: counts[i] ?? "" });
    const remove = Object.assign(document.createElement("button"), { type: "button", textContent: "×" });
    remove.setAttribute("aria-label", `Remove ${f.name}`);
    remove.onclick = () => { fields.splice(i, 1); saveSite(); drawFields(); look(); };
    row.append(name, mode, count, remove);
    return row;
  }));
}
function drawList() {
  const list = lists[listAt];
  $("list").hidden = !list || !boxes[0].checked;
  if (list) $("sample").textContent = `${list.count} found, starting with "${list.sample}"`;
  $("other").hidden = lists.length < 2;
  boxes[0].closest("label").querySelector("output").textContent = list ? list.count : "";
}

// ---------- looking at the open tab

async function refresh() {
  if (running) return;
  const [now] = await chrome.tabs.query({ active: true, currentWindow: true });
  const usable = /^(https?|file):/.test(now?.url || "");
  const before = host;
  tab = usable ? now : null;
  host = usable ? new URL(now.url).host || "This file" : "";
  $("site").textContent = host || "Open a website to collect data from it.";
  $("scrape").disabled = $("pick").disabled = $("useBackup").disabled = !usable;
  if (host !== before) {
    say("");
    $("view").hidden = true;
    wanted = "";
    touched = false;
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
  let found = [];
  if (tab) {
    try {
      await Scraper.inject(tab.id);
      found = (await Scraper.ask(tab.id, "scan", [fields])).sort((a, b) => a.frameId - b.frameId).map((r) => r.value);
    } catch { /* counts are a convenience, so go on without them */ }
  }
  if (turn !== looking || running) return;
  lists = found.find((f) => f.lists.length)?.lists || [];
  listAt = Math.max(0, lists.findIndex((l) => l.key === wanted));
  for (const box of boxes) {
    const total = found.reduce((n, f) => n + (f.counts[box.value] || 0), 0);
    const output = box.closest("label").querySelector("output");
    if (output) output.textContent = total ? total.toLocaleString() + (box.value === "text" ? " words" : "") : "";
  }
  if (suggest && !touched && found[0]) boxes.forEach((b) => (b.checked = b.value === found[0].suggest));
  drawList();
  drawFields(fields.map((_, i) => found.reduce((n, f) => n + (f.fields[i] || 0), 0)));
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
async function setPicking(on) {
  if (on === picking) return;
  try { await inPicker(on ? "start" : "stop"); picking = on; } catch {
    picking = false;
    if (on) say("Chrome doesn't let extensions pick data on this page.", true);
  }
  $("pick").textContent = picking ? "Done picking" : "Pick from page";
  $("pick").classList.toggle("on", picking);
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
    look();
  }
});

// ---------- scraping

function setRunning(on) {
  running = on;
  document.querySelectorAll("fieldset").forEach((f) => (f.disabled = on));
  $("scrape").textContent = on ? "Stop" : "Scrape";
  if (on) $("view").hidden = true;
}
async function scrape(work) {
  await setPicking(false);
  setRunning(true);
  try {
    const data = await work({
      types: chosenTypes(), fields, listKey: lists[listAt]?.weak || wanted ? lists[listAt]?.key || "" : "",
      reach: radio("reach"), maxPages: Math.min(500, Math.max(2, +$("maxPages").value || 10)),
    }, (text) => say([text, "Keep this tab open in front until it finishes."]));
    await finish(data);
  } catch (e) {
    say(e.message, true, e.tried);
  }
  setRunning(false);
  refreshSoon(1500);
}
async function finish(data) {
  const missing = (data.missing || []).map((t) => NAMES[t]).join(", ");
  if (!data.sections.length) {
    say(`No ${missing} found on this page.${backupReady ? " You can try the Python backup above." : ""}`, true);
    return;
  }
  await Store.save(data);
  const rows = data.sections.reduce((n, s) => n + s.rows.length, 0);
  const format = radio("format");
  let saved;
  if (format === "pdf") {
    await chrome.tabs.create({ url: chrome.runtime.getURL("results.html?print=1") });
    saved = `${rows.toLocaleString()} rows ready. Choose "Save as PDF" in the print window.`;
  } else saved = `Saved ${rows.toLocaleString()} rows to ${await Store.download(data, format)}.`;
  const how = { data: "The page itself was unreadable, so this came from its background data.", python: "Collected by the Python backup.", screen: "Read from the screen, so check it for mistakes." }[data.method];
  say([saved, how, ...(data.notes || []), missing && `Not found: ${missing}.`]);
  $("view").hidden = false;
}

$("scrape").onclick = () => {
  if (running) { say("Stopping and keeping what was found…"); Scraper.stop(); return; }
  if (!chosenTypes().length) { say("Choose something to collect first.", true); return; }
  scrape((options, report) => Scraper.run(tab, options, report));
};
$("useBackup").onclick = () => {
  if (!chosenTypes().length) { say("Choose something to collect first.", true); return; }
  scrape((options, report) => Scraper.runPython(tab, options, report));
};
$("view").onclick = () => chrome.tabs.create({ url: chrome.runtime.getURL("results.html") });
$("pick").onclick = () => setPicking(!picking);
$("show").onclick = () => inPicker("showList", [lists[listAt].key]).catch(() => {});
$("other").onclick = () => { listAt = (listAt + 1) % lists.length; wanted = lists[listAt].key; drawList(); $("show").click(); };
boxes.forEach((b) => (b.onchange = () => { touched = true; saveSite(); drawList(); }));
["reach", "formats"].forEach((id) => ($(id).onchange = savePrefs));
$("maxPages").onfocus = () => { document.querySelector("input[name=reach][value=pages]").checked = true; savePrefs(); };
$("form").onsubmit = (e) => e.preventDefault();

async function checkBackup() {
  backupReady = await Helper.isReady();
  $("backup").textContent = backupReady
    ? "Ready. It starts by itself if a page can't be read here."
    : "Not set up yet. Open the webscrap-python folder and double-click install.bat once.";
  $("useBackup").hidden = !backupReady;
  $("recheck").hidden = backupReady;
}
$("recheck").onclick = checkBackup;

chrome.tabs.onActivated.addListener(() => { if (!running) { setPicking(false); refreshSoon(); } });
chrome.tabs.onUpdated.addListener((id, change) => {
  if (id !== tab?.id && tab) return;
  if (change.status === "loading") picking && !running && setPicking(false);
  if (change.status === "complete" || change.url) refreshSoon(700);
});

(async () => {
  const { prefs = {} } = await chrome.storage.local.get("prefs");
  document.querySelector(`input[name=format][value=${prefs.format || "csv"}]`).checked = true;
  document.querySelector(`input[name=reach][value=${prefs.reach || "page"}]`).checked = true;
  $("maxPages").value = prefs.maxPages || 10;
  checkBackup();
  await refresh();
})();
