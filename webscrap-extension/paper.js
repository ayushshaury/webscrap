// The scrapbook: lays a result out on grid paper with tape, stickers and photos. PDFs and saved web pages are made of it.
// Soft shadows turn into blurry pictures in a PDF, so everything here has hard edges.
const Paper = (() => {
  const { color, isUrl, kindOf, short, plural } = UI;
  const MOST = 600; // photos in one scrapbook
  const SNAP = 640, THUMB = 220; // how many pixels a photo gets, enough for sharp printing
  const OURS = { items: 1, custom: 1, text: 1, headings: 1, links: 1, images: 1, contacts: 1, details: 1, screen: 1 }; // the titles that are our words
  const STICKERS = ["heart", "bolt", "flower", "eyes", "star", "receipt"];

  const safe = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  const cut = (s, most) => (s.length > most ? `${s.slice(0, most - 1)}…` : s);
  const link = (url, inside = safe(cut(short(url), 70))) => (isUrl(url) ? `<a href="${safe(url)}" target="_blank" rel="noreferrer">${inside}</a>` : inside);
  const style = (i) => ` style="--c:${color(i)}"`;
  // A third of the colour and the rest white, for the card behind a photo.
  const tint = (hex) => `#${[1, 3, 5].map((at) => Math.round(255 - (255 - parseInt(hex.slice(at, at + 2), 16)) * 0.34).toString(16).padStart(2, "0")).join("")}`;

  // ---------- drawings. They are copied in, because a saved page has no brand.svg next to it.

  let drawings = null;
  const art = (name, under = "") => { const s = drawings.getElementById(name); return `<svg viewBox="${s.getAttribute("viewBox")}" aria-hidden="true">${under}${s.innerHTML}</svg>`; };
  // A sticker starts with its white edge. A darker copy, a little bigger and lower, makes it stand out on white paper.
  function sticker(name) {
    const edge = drawings.getElementById(`s-${name}`).firstElementChild.cloneNode(true);
    for (const node of [edge, ...edge.querySelectorAll("[stroke-width]")]) node.setAttribute("stroke-width", +node.getAttribute("stroke-width") + 4);
    for (const at of ["fill", "stroke"]) edge.setAttribute(at, "#b9c4f5");
    return art(`s-${name}`, `<g transform="translate(0 2.500)">${edge.outerHTML}</g>`);
  }
  const FACE = `<svg class="p-face" viewBox="18 24 100 92" aria-hidden="true" fill="none" stroke="#2036f5" stroke-width="12" stroke-linecap="round" stroke-linejoin="round"><g fill="#ff6cc3" stroke="none"><ellipse cx="30" cy="73" rx="9" ry="5.5"/><ellipse cx="108" cy="72" rx="9" ry="5.5"/></g><path d="M43 43v14" stroke-width="17"/><path d="M78 53c5-10 17-10 22 0M41 81v2c0 12 5 19 14 19s14-7 14-18v0c0 10 6 16 15 15s13-8 12-19v-2"/></svg>`;

  // ---------- how a part is laid out

  // Roughly how many characters wide a table wants to be. Decides between upright pages, sideways pages and a card for every row.
  function wish(s, kinds) {
    const some = s.rows.slice(0, 300);
    return s.columns.reduce((sum, name, c) => {
      const sizes = some.map((r) => r[c].length).sort((a, b) => a - b), usual = sizes[Math.floor(sizes.length * 0.8)] || 0;
      return sum + 3 + (kinds[c] === "image" ? 7 : Math.max(Math.min(name.length, 16), Math.min(usual, { link: 24, number: 14, text: 30 }[kinds[c]])));
    }, 4);
  }
  function plan(s) {
    const kinds = s.columns.map((_, c) => kindOf(s, c));
    if (s.id === "text" || s.id === "details" || s.id === "headings") return { s, kinds, as: s.id };
    if (kinds.includes("image") && (s.layout || (s.id === "images" ? "cards" : "table")) === "cards") return { s, kinds, as: "snaps" };
    const width = wish(s, kinds);
    return { s, kinds, as: width > 176 ? "records" : "table", wide: width > 112 && width <= 176 };
  }

  // ---------- photos

  const key = (url, most, behind) => `${most} ${behind} ${url}`;
  // Which photos a part needs, and how big.
  function photosOf({ s, kinds, as }) {
    if (as === "snaps") { const c = kinds.indexOf("image"); return s.rows.map((r, i) => [r[c], SNAP, tint(color(i))]); }
    if (as === "table" || as === "records") return kinds.flatMap((kind, c) => (kind === "image" ? s.rows.map((r) => [r[c], THUMB, "#fff"]) : []));
    return [];
  }
  async function getPhotos(data, plans, report, lasting) {
    const wanted = new Map(plans.flatMap(photosOf).filter(([url]) => url).map((p) => [key(...p), p])), some = [...wanted].slice(0, MOST), photos = new Map();
    if (!some.length) return photos;
    Images.start();
    await Images.from(data.url);
    let done = 0;
    await Images.each(some, async ([id, [url, most, behind]]) => {
      try {
        const file = await Images.small(url, data, most, behind);
        photos.set(id, lasting ? await asText(file) : URL.createObjectURL(file));
      } catch { /* the link takes its place */ }
      report?.(++done, some.length);
    }, 8);
    return photos;
  }
  const asText = (blob) => new Promise((done) => { const reader = new FileReader(); reader.onload = () => done(reader.result); reader.readAsDataURL(blob); });

  // ---------- the parts

  const picture = (photos, url, most, behind, about) => { const at = photos.get(key(url, most, behind)); return at && `<img src="${at}" alt="${safe(about)}">`; };

  function table({ s, kinds }, photos) {
    const name = kinds.indexOf("text");
    const cell = (v, c, r) => {
      if (!v) return "<td></td>";
      if (kinds[c] === "image") { const img = picture(photos, v, THUMB, "#fff", r[name] || ""); return img ? `<td class="p-pic">${link(v, img)}</td>` : `<td class="p-link">${link(v)}</td>`; }
      if (isUrl(v)) return `<td class="p-link">${link(v)}</td>`;
      return `<td class="${kinds[c] === "number" ? "p-number" : c === name ? "p-name" : ""}${/\S{28}/.test(v) ? " p-long" : ""}">${safe(v)}</td>`;
    };
    return `<div class="p-sheet p-table"><table><thead><tr><td></td>${s.columns.map((n, c) => `<th scope="col" class="${kinds[c] === "number" ? "p-number" : ""}"><b class="p-tag"${style(c)}>${safe(n || `Column ${c + 1}`)}</b></th>`).join("")}</tr></thead>` +
      `<tbody>${s.rows.map((r, i) => `<tr><td class="p-n">${i + 1}</td>${r.map((v, c) => cell(v, c, r)).join("")}</tr>`).join("")}</tbody></table></div>`;
  }

  // Every row is a polaroid.
  function snaps({ s, kinds }, photos, wide) {
    const image = kinds.indexOf("image"), words = kinds.flatMap((k, c) => (k === "image" || k === "link" ? [] : [c])), to = kinds.indexOf("link"), across = wide ? 5 : s.rows.length < 3 ? 2 : 3;
    const all = s.rows.map((r, i) => {
      const [name, ...rest] = words.map((c) => r[c]).filter(Boolean), url = r[image], img = url && picture(photos, url, SNAP, tint(color(i)), name || "");
      const about = name ? safe(cut(name, 90)) : "";
      return `<figure class="p-snap"${style(i)}><i class="p-tape"></i><div>${img ? link(url, img) : url ? `<small>${link(url)}</small>` : ""}</div><figcaption>${about ? `<b>${to >= 0 && r[to] ? link(r[to], about) : about}</b>` : ""}${rest.slice(0, 3).map((v) => `<p>${safe(cut(v, 90))}</p>`).join("")}</figcaption></figure>`;
    });
    const lines = [];
    for (let i = 0; i < all.length; i += across) lines.push(`<div class="p-line">${all.slice(i, i + across).join("")}${'<i class="p-gap"></i>'.repeat(Math.max(0, across - (all.length - i)))}</div>`);
    return `<div class="p-snaps">${lines.join("")}</div>`;
  }

  // For tables that are too wide for paper: every row gets a card with all its values.
  function records({ s, kinds }, photos) {
    const name = Math.max(0, kinds.indexOf("text"));
    const all = s.rows.map((r, i) => {
      const image = kinds.findIndex((k, c) => k === "image" && r[c]), img = image >= 0 && picture(photos, r[image], THUMB, "#fff", r[name]);
      const lines = r.map((v, c) => (v && c !== name && !(c === image && img) ? `<dt><b class="p-tag"${style(c)}>${safe(s.columns[c])}</b></dt><dd>${isUrl(v) ? link(v) : safe(v)}</dd>` : "")).join("");
      return `<article class="p-record"><header>${img ? link(r[image], img) : ""}<h3${style(i)}><i>${i + 1}</i>${safe(r[name] || `Row ${i + 1}`)}</h3></header><dl>${lines}</dl></article>`;
    });
    const lines = [];
    for (let i = 0; i < all.length; i += 2) lines.push(`<div class="p-pair">${all.slice(i, i + 2).join("")}</div>`);
    return lines.join("");
  }

  const readable = ({ s }) => `<div class="p-sheet p-read">${s.rows.map(([kind, text]) => {
    const t = safe(text);
    if (kind.startsWith("Heading")) { const n = Math.min(6, +kind.slice(-1) + 2); return `<h${n}>${t}</h${n}>`; }
    return { "List item": `<p class="p-li">${t}</p>`, Quote: `<blockquote>${t}</blockquote>`, Code: `<pre>${t}</pre>` }[kind] || `<p>${t}</p>`;
  }).join("")}</div>`;
  const details = ({ s }) => `<div class="p-sheet"><dl class="p-details">${s.rows.map(([name, v], i) => `<div><dt><b class="p-tag"${style(i)}>${safe(name)}</b></dt><dd>${isUrl(v) ? link(v) : safe(v)}</dd></div>`).join("")}</dl></div>`;
  function headings({ s }) {
    const levels = s.rows.map(([l]) => +l.slice(-1) || 1), first = Math.min(...levels);
    return `<div class="p-sheet p-outline">${s.rows.map(([l, text], i) => `<p style="--c:${color(levels[i] - 1)};--in:${levels[i] - first}"><b class="p-tag">${safe(l.toLowerCase())}</b>${safe(text)}</p>`).join("")}</div>`;
  }

  // ---------- putting it together

  const shapes = { table, snaps, records, text: readable, details, headings };
  // report(done, total) follows the photos. lasting keeps them inside the text, for a file.
  // Returns { html, css }: the scrapbook, and the page settings that go with it.
  async function make(data, report, lasting = false) {
    drawings ||= new DOMParser().parseFromString(await (await fetch("brand.svg")).text(), "image/svg+xml");
    const plans = data.sections.map(plan), wide = plans.some((p) => p.wide), photos = await getPhotos(data, plans, report, lasting);
    const rows = data.sections.reduce((n, s) => n + s.rows.length, 0), number = rows.toLocaleString();
    const how = { data: "from the page's background data", python: "by the Python backup", screen: "read from the screen, so check it for mistakes", image: "read from an image, so check it for mistakes" }[data.method];
    const host = isUrl(data.url) ? new URL(data.url).host.replace(/^www\./, "") : "";
    const count = (s) => (s.id === "text" ? plural(s.rows.length, "line", "lines") : plural(s.rows.length, "row", "rows"));

    const html = `<div class="paper${wide ? " p-wide" : ""}">
<header class="p-top"><div class="p-word">${art("word")}</div><div class="p-pile">${["flower", "heart", "bolt"].map(sticker).join("")}</div></header>
<div class="p-hero">
<div class="p-me"><div class="p-legs">${art("leg")}${art("leg")}</div><p><b style="--n:${number.length}">${number}</b>${rows === 1 ? "row" : "rows"}</p>${FACE}<span class="p-star">${sticker("star")}</span></div>
<div class="p-note"><i class="p-tape" style="--c:#8fd3ff"></i><h1>${safe(data.title || data.url)}</h1>${data.url ? `<p>${link(data.url, safe(cut(data.url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""), 110)))}</p>` : ""}<p>${new Date(data.scrapedAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}${how ? `, ${how}` : ""}</p></div>
</div>
${plans.length > 1 ? `<nav class="p-inside"><span>What's inside</span>${plans.map(({ s }, i) => `<a href="#p${i}"${style(i)}>${safe(cut(s.title, 40))} <i>${s.rows.length.toLocaleString()}</i></a>`).join("")}</nav>` : ""}
${plans.map((p, i) => `<section class="p-part" id="p${i}"${style(i)}><div class="p-title"><h2 class="${OURS[p.s.id] || /^(Table|Data) \d+$/.test(p.s.title) ? "p-ours" : ""}">${safe(p.s.title)}</h2><span>${count(p.s)}</span></div>${p.as === "snaps" || p.as === "records" ? "" : `<div class="p-corner">${sticker(STICKERS[i % STICKERS.length])}</div>`}${shapes[p.as](p, photos, wide)}</section>`).join("\n")}
<footer class="p-bye"><span>Thanks 4 scraping</span>${sticker("heart")}</footer>
</div>`;
    return { html, css: `@page { ${wide ? "size: landscape; " : ""}@bottom-left { content: ${JSON.stringify(host)}; } }` };
  }

  const read = async (path) => (await fetch(path)).blob();
  // One web page with everything inside it, so it also works without internet, and after the website has changed.
  async function file(data, report) {
    const { html, css } = await make(data, report, true);
    const [look, bold, black, icon] = await Promise.all([(await read("paper.css")).text(), ...["fonts/scrappy-bold.woff2", "fonts/scrappy-black.woff2", "icons/32.png"].map(async (f) => asText(await read(f)))]);
    const letters = [[700, bold], [900, black]].map(([weight, from]) => `@font-face { font-family: Scrappy; font-weight: ${weight}; src: url(${from.replace(/^data:[^;]*/, "data:font/woff2")}); }`).join("\n");
    return { name: `${Formats.base(data)}.html`, mime: "text/html", text: `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>${safe(data.title)}</title>
<link rel="icon" href="${icon}">
<style>
${letters}
body { margin: 0; }
${look}${css}
</style>
</head>
<body class="p-desk">
${html}
</body>
</html>
` };
  }

  return { make, file };
})();
