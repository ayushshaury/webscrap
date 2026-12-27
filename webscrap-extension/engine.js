// Reads a web page. This one file runs inside the extension and inside the Python backup,
// so both collect data the same way and return it in the same shape.
//
// In a page:   start(options), then poll() until done, then take()
// Afterwards:  merge() joins several pages or frames, finalize() turns them into tidy tables
(() => {
  if (globalThis.__webscrap) return;

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // Joiners (U+200C, U+200D) are kept because Hindi and other scripts need them.
  const clean = (s) => String(s ?? "").replace(/[\s\u200b\u200e\u200f\ufeff]+/g, " ").trim();
  const median = (list) => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
  // An irregular selection from the whole list, so a repeating pattern in it can't give a false picture.
  const some = (list, count) => (list.length <= count ? list : Array.from({ length: count }, (_, i) => list[Math.floor(((i * 0.618034) % 1) * list.length)]));
  const SKIP_TAGS = new Set(["script", "style", "noscript", "template", "link", "meta", "head", "iframe", "object", "embed"]);
  const SITE_AREAS = "nav,header,footer,aside,[role=navigation],[role=menu],[role=menubar],[role=banner],[role=contentinfo]";

  // ---------------------------------------------------------------- page access, including shadow DOM

  let roots = [document];
  const chromeDom = globalThis.chrome?.dom;
  const shadowOf = (el) => el.shadowRoot ||
    (chromeDom?.openOrClosedShadowRoot && el instanceof HTMLElement ? chromeDom.openOrClosedShadowRoot(el) : null);

  function refreshRoots() {
    roots = [document];
    for (const root of roots) {
      for (const el of root.querySelectorAll("*")) {
        const shadow = shadowOf(el);
        if (shadow) roots.push(shadow);
      }
    }
  }
  const all = (selector) => roots.flatMap((r) => [...r.querySelectorAll(selector)]);
  const up = (el) => el.parentElement || (el.parentNode instanceof ShadowRoot ? el.parentNode.host : null);
  function within(el, selector) {
    for (let e = el; e; e = up(e)) if (e.matches(selector)) return e;
    return null;
  }
  // Child nodes as they are drawn: shadow content instead of the host's own children, slots filled in.
  function kids(el) {
    if (roots.length > 1) {
      const shadow = shadowOf(el);
      if (shadow) return [...shadow.childNodes];
      if (el.localName === "slot") {
        const assigned = el.assignedNodes({ flatten: true });
        if (assigned.length) return assigned;
      }
    }
    return [...el.childNodes];
  }
  const visible = (el) => !el.checkVisibility || el.checkVisibility({ visibilityProperty: true }) ||
    getComputedStyle(el).display === "contents";
  const isBlock = (el) => !/^(inline|contents|none|ruby)/.test(getComputedStyle(el).display);
  const isNoise = (el) => /cookie|consent|gdpr/i.test(`${el.id} ${el.getAttribute("class") || ""}`) &&
    /fixed|sticky/.test(getComputedStyle(el).position);

  function textOf(el) {
    if (roots.length === 1) return clean(el.innerText ?? el.textContent);
    let out = "";
    const walk = (node) => {
      if (node.nodeType === Node.TEXT_NODE) out += node.data;
      if (node.nodeType !== Node.ELEMENT_NODE || SKIP_TAGS.has(node.localName) || !visible(node)) return;
      const gap = node.localName === "br" || isBlock(node) ? " " : "";
      out += gap;
      kids(node).forEach(walk);
      out += gap;
    };
    walk(el);
    return clean(out);
  }

  // Text cut off with "..." often has the full version in its tooltip.
  // Some sites cut names without any dots: "Asus VivoBook X4" for "Asus VivoBook X441NA".
  const cutInWord = (text, longer) => longer.length > text.length && longer.startsWith(text) && /[\p{L}\p{N}]{2}/u.test(longer.slice(text.length - 1, text.length + 1));
  function fullText(el) {
    const text = textOf(el);
    const start = text.match(/^(.{3,}?)\s*(\.{3}|…)$/)?.[1].toLowerCase();
    if (!start && (text.length < 10 || text.length > 300)) return text;
    for (const from of [el, within(el, "a"), start && el.querySelector("[title],[aria-label]")]) {
      for (const name of ["title", "aria-label"]) {
        const longer = from ? clean(from.getAttribute(name)) : "";
        if (start ? longer.toLowerCase().startsWith(start) : cutInWord(text, longer)) return longer;
      }
    }
    return text;
  }

  function imageUrl(img) {
    const fromSet = (set) => (set || "").split(/,\s+/).map((part) => {
      const [url, size] = part.trim().split(/\s+/);
      return { url, size: parseFloat(size) || 1 };
    }).sort((a, b) => b.size - a.size)[0]?.url;
    const lazy = ["data-src", "data-lazy-src", "data-original", "data-lazy", "data-image"].map((a) => img.getAttribute(a));
    const real = [img.currentSrc, img.src, ...lazy, fromSet(img.getAttribute("data-srcset")), fromSet(img.srcset)]
      .find((u) => u && !/^(data|blob):|placeholder|blank\.gif|spacer|transparent\.(gif|png)|pixel\.gif/i.test(u));
    try { return real ? new URL(real, document.baseURI).href : ""; } catch { return ""; }
  }

  // ---------------------------------------------------------------- long lists that recycle their rows

  // Many long lists delete the rows that leave the screen, or fill the same few elements with new rows.
  let recycler = null; // the element that scrolls such a list, once one is found
  const rowPlace = new WeakMap(); // how far down the page or the list a row was, to tell identical rows apart
  function placed(row, el) {
    if (recycler && el) {
      const inside = recycler !== document.scrollingElement && isInside(el, recycler);
      rowPlace.set(row, el.getBoundingClientRect().top + scrollY + (inside ? recycler.scrollTop : 0));
    }
    return row;
  }
  function isInside(el, outer) {
    for (let e = el; e; e = up(e)) if (e === outer) return true;
    return false;
  }
  // Parts of a snapshot that stand outside the recycling list. They stay as they are, so the latest look is enough.
  const still = new WeakSet();
  function markStill(part, el) {
    if (recycler && el && !isInside(el, recycler)) still.add(part);
    return part;
  }
  // Reused elements can be in any order in the page, so put them in the order in which they are seen.
  function asSeen(list, first = (x) => x) {
    if (!recycler) return list;
    const at = new Map(list.map((x) => [x, first(x).getBoundingClientRect()]));
    return [...list].sort((a, b) => Math.round((at.get(a).top - at.get(b).top) / 4) || at.get(a).left - at.get(b).left);
  }

  // ---------------------------------------------------------------- readers, one per kind of data

  function mainArea() {
    const body = document.body || document.documentElement;
    if (roots.length > 1) return body;
    const size = (el) => (el.innerText || "").length;
    const best = all("main,[role=main],article,#content,#main").filter(visible)
      .map((el) => ({ el, size: size(el) })).sort((a, b) => b.size - a.size)[0];
    return best && best.size >= size(body) * 0.4 ? best.el : body;
  }

  function readText() {
    const KINDS = {
      h1: "Heading 1", h2: "Heading 2", h3: "Heading 3", h4: "Heading 4", h5: "Heading 5", h6: "Heading 6",
      p: "Paragraph", li: "List item", blockquote: "Quote", pre: "Code", tr: "Table row",
    };
    const SKIP = "nav,footer,aside,svg,select,textarea,button:not([aria-expanded]):not([aria-controls]),[role=navigation],[role=menu]";
    const rows = [];
    const blocks = new WeakMap();
    const hasBlock = (el) => {
      if (!blocks.has(el)) {
        blocks.set(el, kids(el).some((c) => c.nodeType === Node.ELEMENT_NODE && !SKIP_TAGS.has(c.localName) && (isBlock(c) || hasBlock(c))));
      }
      return blocks.get(el);
    };
    // Text inside closed accordions and unselected tabs is on the page but hidden. Read it anyway.
    const folded = new Set(all("[role=tabpanel]"));
    for (const el of all('[aria-expanded="false"][aria-controls]')) {
      const target = !within(el, SITE_AREAS) && el.getRootNode().getElementById(el.getAttribute("aria-controls"));
      if (target) folded.add(target);
    }
    const walk = (el, kind, force) => {
      let inline = "";
      const flush = () => { if (clean(inline)) rows.push([kind, clean(inline)]); inline = ""; };
      for (const node of kids(el)) {
        if (node.nodeType === Node.TEXT_NODE) { inline += node.data; continue; }
        if (node.nodeType !== Node.ELEMENT_NODE || SKIP_TAGS.has(node.localName) || node.matches(SKIP)) continue;
        const show = force || folded.has(node);
        if ((!show && !visible(node)) || isNoise(node)) continue;
        const own = KINDS[node.localName];
        if (node.localName === "br") inline += " ";
        else if (node.localName === "pre") { flush(); if (node.innerText.trim()) rows.push([own, node.innerText.trim()]); }
        else if (node.localName === "tr") {
          flush();
          const line = [...node.cells].map(textOf).filter(Boolean).join(" | ");
          if (line) rows.push([own, line]);
        } else if (own && !hasBlock(node)) { flush(); if (textOf(node)) rows.push([own, textOf(node)]); }
        else if (own || isBlock(node) || hasBlock(node)) { flush(); walk(node, own || kind, show); }
        else inline += roots.length === 1 ? node.innerText ?? node.textContent : ` ${textOf(node)} `;
      }
      flush();
    };
    walk(mainArea(), "Paragraph", false);
    return rows;
  }

  function readTables() {
    const tables = [];
    const nearestHeading = (el) => {
      for (let node = el, i = 0; node && i < 4; node = up(node), i++) {
        for (let prev = node.previousElementSibling, j = 0; prev && j < 4; prev = prev.previousElementSibling, j++) {
          const h = prev.matches("h1,h2,h3,h4,h5,h6") ? prev : [...prev.querySelectorAll("h1,h2,h3,h4,h5,h6")].pop();
          if (h && visible(h)) return textOf(h);
        }
      }
      return "";
    };
    const add = (el, caption, columns, rows) => {
      const filled = rows.filter((r) => r.some(Boolean));
      if (filled.length && columns.length > 1) {
        const body = [...el.querySelectorAll("tr,[role=row]")].pop();
        tables.push(markStill({ title: caption || clean(el.getAttribute("aria-label")) || nearestHeading(el), columns, rows: filled }, body));
      }
    };

    for (const table of all("table")) {
      if (!visible(table) || table.querySelector("table") || table.matches("[role=presentation],[role=grid] table") || within(table, "nav,footer,[role=navigation]")) continue;
      // Lay the cells out on a grid so merged cells land in the right columns.
      const grid = [...table.rows].map(() => []);
      [...table.rows].forEach((tr, r) => {
        let c = 0;
        for (const cell of tr.cells) {
          while (grid[r][c]) c++;
          const value = { text: textOf(cell), head: cell.localName === "th", wide: cell.colSpan };
          for (let y = r; y < Math.min(grid.length, r + (cell.rowSpan || grid.length)); y++) {
            for (let x = c; x < c + Math.min(cell.colSpan, 100); x++) grid[y][x] = value;
          }
          c += cell.colSpan;
        }
      });
      const width = Math.max(0, ...grid.map((r) => r.length));
      let heads = 0;
      while (heads < grid.length - 1 && grid[heads].length &&
        (table.rows[heads].parentElement.localName === "thead" || grid[heads].every((c) => c?.head))) heads++;
      const columns = Array.from({ length: width }, (_, x) => {
        const names = grid.slice(0, heads).filter((r) => r[x] && r[x].wide < width).map((r) => r[x].text).filter(Boolean);
        return [...new Set(names)].join(" ") || `Column ${x + 1}`;
      });
      const rows = grid.slice(heads).map((r, i) => placed(columns.map((_, x) => (r[x] && !(x > 0 && r[x].wide >= width) ? r[x].text : "")), table.rows[heads + i]));
      add(table, clean(table.caption?.innerText), columns, rows);
    }

    // Grids built from plain elements, as used by many web apps.
    for (const grid of all("[role=grid],[role=table],[role=treegrid]")) {
      if (!visible(grid) || (grid.localName === "table" && !grid.querySelector("table"))) continue;
      const lines = new Map(), firsts = new Map();
      const cellsOf = (row) => {
        const cells = [];
        const visit = (n) => {
          if (n.nodeType !== Node.ELEMENT_NODE) return;
          if (n.matches("[role=cell],[role=gridcell],[role=columnheader],[role=rowheader],td,th")) cells.push(n);
          else kids(n).forEach(visit);
        };
        kids(row).forEach(visit);
        return cells;
      };
      const visitRows = (n) => {
        if (n.nodeType !== Node.ELEMENT_NODE) return;
        if (n.matches("[role=row],tr")) {
          const id = n.getAttribute("aria-rowindex") || `row${lines.size}`;
          if (!firsts.has(id)) firsts.set(id, n);
          lines.set(id, [...(lines.get(id) || []), ...cellsOf(n)]);
        } else kids(n).forEach(visitRows);
      };
      visitRows(grid);
      const found = [...lines.keys()].filter((id) => lines.get(id).length);
      if (!found.length) continue;
      const cellsIn = (id) => lines.get(id).sort((a, b) => (+a.getAttribute("aria-colindex") || 0) - (+b.getAttribute("aria-colindex") || 0));
      let heads = 0;
      while (heads < found.length && lines.get(found[heads]).every((c) => c.matches("[role=columnheader],th"))) heads++;
      // With several heading rows, the one with the most cells names the columns. The others name groups of columns.
      const header = found.slice(0, heads).map(cellsIn).sort((a, b) => b.length - a.length)[0]?.map(textOf) || [];
      const ids = asSeen(found.slice(heads), (id) => firsts.get(id));
      const all2d = ids.map(cellsIn);
      const width = Math.max(header.length, ...all2d.map((r) => r.length));
      const columns = Array.from({ length: width }, (_, i) => header[i] || `Column ${i + 1}`);
      if (header.length || all2d.length > 1) add(grid, "", columns, all2d.map((r, n) => placed(columns.map((_, i) => (r[i] ? textOf(r[i]) : "")), firsts.get(ids[n]))));
    }
    return tables;
  }

  function readLinks() {
    const found = new Map();
    for (const a of all("a[href],area[href]")) {
      if (!/^https?:/.test(a.href)) continue;
      const label = fullText(a) || clean(a.getAttribute("aria-label") || a.title || a.querySelector("img")?.alt || a.getAttribute("alt"));
      if (!found.get(a.href)) found.set(a.href, label);
    }
    return [...found].map(([url, label]) => [label, url]);
  }

  function readImages() {
    const found = new Map();
    for (const img of all("img")) {
      const url = imageUrl(img);
      if (url && !(img.naturalWidth && img.naturalWidth <= 2) && !found.get(url)) found.set(url, clean(img.alt));
    }
    for (const el of all('[style*="url("]')) {
      const match = getComputedStyle(el).backgroundImage.match(/url\("(https?:[^"]+)"\)/);
      if (match && !found.has(match[1])) found.set(match[1], clean(el.getAttribute("aria-label")));
    }
    return [...found].map(([url, label]) => [label, url]);
  }

  function readContacts() {
    const text = roots.length === 1 ? document.body?.innerText || "" : textOf(document.body);
    const fromLinks = (scheme) => all(`a[href^="${scheme}:" i]`).map((a) => {
      const raw = a.getAttribute("href").slice(scheme.length + 1).split("?")[0];
      try { return decodeURIComponent(raw); } catch { return raw; }
    });
    const labelled = [...text.matchAll(/(?:phone|mobile|call|tel|contact|whats\s?app)[^\d+\n]{0,20}(\+?\d[\d ().-]{7,16}\d)/gi)].map((m) => m[1]);
    const rows = [
      ...[...fromLinks("mailto"), ...(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}/gi) || [])]
        .filter((e) => e.includes("@")).map((e) => ["Email", e.trim().toLowerCase()]),
      ...[...fromLinks("tel"), ...(text.match(/\+\d[\d ().-]{8,17}\d/g) || []), ...labelled].filter(Boolean).map((p) => ["Phone", clean(p)]),
    ];
    const seen = new Set();
    return rows.filter(([kind, value]) => {
      const id = kind === "Phone" ? value.replace(/\D/g, "").slice(-10) : value;
      return !seen.has(id) && seen.add(id);
    });
  }

  function readDetails() {
    const rows = [];
    const add = (name, value) => {
      const v = clean(value);
      if (v && rows.length < 150 && !rows.some((r) => r[1] === v && (r[0] === name || v.length > 20))) rows.push([name, v]);
    };
    const meta = (...names) => names.map((n) => document.querySelector(`meta[name="${n}" i],meta[property="${n}" i]`)?.content).find(Boolean);
    add("Title", meta("og:title") || document.title);
    add("Description", meta("description", "og:description"));
    add("Site", meta("og:site_name"));
    add("Author", meta("author", "article:author"));
    add("Published", meta("article:published_time", "date", "dc.date"));
    add("Updated", meta("article:modified_time", "og:updated_time"));
    add("Keywords", meta("keywords"));
    add("Image", meta("og:image"));
    add("Address", document.querySelector("link[rel=canonical]")?.href || location.href);
    add("Language", document.documentElement.lang);
    for (const script of all('script[type="application/ld+json"]')) {
      let data;
      try { data = JSON.parse(script.textContent); } catch { continue; }
      for (const item of [data].flat().flatMap((d) => d?.["@graph"] || d)) {
        const type = [item?.["@type"]].flat()[0];
        if (!type || /^(WebSite|BreadcrumbList|SearchAction|ImageObject|ItemList)$/.test(type)) continue;
        for (const [key, value] of Object.entries(flatten(item))) add(`${type} ${key.replace(/\./g, " ")}`, value);
      }
    }
    for (const prop of all("[itemscope] [itemprop]")) {
      add(prop.getAttribute("itemprop"), prop.content || prop.getAttribute("datetime") || (prop.matches("img") ? imageUrl(prop) : textOf(prop)).slice(0, 500));
    }
    return rows;
  }

  // ---------------------------------------------------------------- repeated items (products, posts, results…)

  const STATE_CLASS = /^(active|selected|current|hover(ed)?|focus(ed)?|opened?|closed|first|last|odd|even|visible|hidden|show|loaded|loading|lazy\w*|(is|has|js|ng)-.*)$/i;
  const classesOf = (el) => [...(el.classList || [])].filter((c) => !STATE_CLASS.test(c) && !/\d{3,}/.test(c));
  const step = (el) => { const c = classesOf(el)[0]; return el.localName + (c ? `.${c}` : ""); };
  function pathOf(parent) {
    let el = parent instanceof ShadowRoot ? parent.host : parent instanceof Document ? null : parent;
    const names = el ? [step(el)] : [];
    for (el = el && up(el); el && names.length < 5; el = up(el)) names.unshift(el.localName);
    return names.join(">");
  }
  function shape(el, depth = 3, path = "", out = new Set()) {
    for (const c of el.children) {
      const p = `${path}>${c.localName}`;
      out.add(p);
      if (depth > 1) shape(c, depth - 1, p, out);
    }
    return out;
  }
  function overlap(a, b) {
    const shared = [...a].filter((x) => b.has(x)).length;
    return a.size + b.size ? shared / (a.size + b.size - shared) : 1;
  }

  // Some pages spread one item over several neighbouring elements, such as a title row and a details row.
  function repeatingPattern(children) {
    if (children.length < 6) return null;
    const named = children.map((c) => `${c.localName}.${classesOf(c).sort().join(".")}`);
    // Old pages often have no class names at all. Then tell the parts apart by what is inside them.
    const bare = new Set(named).size === 1 && !classesOf(children[0]).length;
    const kinds = bare ? children.map((c) => [...shape(c, 2)].sort().join()) : named;
    for (const kind of new Set(kinds)) {
      const at = kinds.flatMap((k, i) => (k === kind ? [i] : []));
      const gaps = at.slice(1).map((x, i) => x - at[i]);
      const gap = median(gaps);
      if (at.length < (bare ? 4 : 3) || gap < 2 || gap > 6 || at.length * gap < children.length * 0.6) continue;
      if (gaps.filter((g) => g === gap).length < gaps.length * 0.8) continue;
      const [lead, ...others] = children.slice(at[0], at[0] + gap);
      const differs = others.some((c) => c.localName !== lead.localName || overlap(shape(c), shape(lead)) < (bare ? 0.51 : 0.5));
      // Every fourth product having a "Sale" badge is not a pattern: those are whole items with something extra.
      const extra = bare && others.some((c) => {
        const [small, large] = [shape(c), shape(lead)].sort((a, b) => a.size - b.size);
        return small.size > 1 && [...small].every((s) => large.has(s));
      });
      if (differs && !extra) return at.map((i) => children.slice(i, i + gap));
      if (!bare) return null; // just odd and even rows
    }
    return null;
  }

  // Do these elements have roughly the same build?
  function alike(els) {
    const shapes = some(els, 8).map((e) => shape(e));
    return shapes.some((a) => shapes.reduce((sum, b) => sum + overlap(a, b), -1) / (shapes.length - 1) >= 0.5);
  }
  function groupChildren(parent) {
    const children = [...parent.children].filter((c) => !SKIP_TAGS.has(c.localName) && !/^(br|hr|option|source|path|g)$/.test(c.localName));
    if (children.length < 2) return [];
    const path = pathOf(parent);
    const groups = [];
    const pattern = repeatingPattern(children);
    if (pattern) groups.push({ key: `${path}>>${step(pattern[0][0])}`, path, lead: pattern[0][0], pattern: true, items: pattern });
    const byTag = new Map();
    children.forEach((c) => byTag.set(c.localName, [...(byTag.get(c.localName) || []), c]));
    for (const [tag, els] of byTag) {
      if (els.length < 2) continue;
      const counts = new Map();
      els.forEach((e) => classesOf(e).forEach((c) => counts.set(c, (counts.get(c) || 0) + 1)));
      const common = [...counts].filter(([, n]) => n >= els.length * 0.6).sort((a, b) => b[1] - a[1])[0]?.[0];
      // Without a shared class these may be the parts of one item, such as its picture and its price.
      if (!common && (pattern || (/^(div|section|span|p|a)$/.test(tag) && !alike(els)))) continue;
      const items = common ? els.filter((e) => e.classList.contains(common)) : els;
      groups.push({ key: `${path}>${tag}${common ? `.${common}` : ""}`, path, lead: items[0], common, items: items.map((e) => [e]) });
    }
    return groups;
  }

  const JOINER = /^[\s|•·,–—:()/\\-]*(by|in|on|at|and|or|of|to|for|via|from|with|von|par|de|por|di|द्वारा|में)?[\s|•·,–—:()/\\-]*$/i;

  // Reads one item into { "text|path": [values], "link|path": [...], "image|path": [...] }.
  function readItem(els, hints) {
    const record = {};
    const fresh = new Set();
    let turn = 0;
    const add = (kind, path, value, el) => {
      if (!value) return;
      const key = `${kind}|${path}`;
      (record[key] ||= []).push(value);
      turn++;
      if (fresh.has(key)) hints[key].at.push(turn);
      if (hints && !hints[key]) {
        fresh.add(key);
        const style = getComputedStyle(el);
        const names = [el, up(el)].map((e) => e && ["itemprop", "data-testid", "data-test", "class", "id"].map((a) => e.getAttribute(a) || "").join(" "));
        hints[key] = {
          at: [turn], // where in the item it comes, to match labels with their values
          names, heading: !!within(el, "h1,h2,h3,h4,h5,h6"), linked: !!within(el, "a"),
          size: parseFloat(style.fontSize) * (parseInt(style.fontWeight, 10) >= 600 ? 1.2 : 1),
        };
      }
    };
    const inner = (el, path, textDone) => {
      for (const c of kids(el)) if (c.nodeType === Node.ELEMENT_NODE) visit(c, `${path}>${step(c)}`, textDone);
    };
    const visit = (el, path, textDone) => {
      if (SKIP_TAGS.has(el.localName) || /^(button|select|textarea|input|svg)$/.test(el.localName) || !visible(el)) return;
      if (el.localName === "img") {
        add("image", path, imageUrl(el), el);
        if (!textDone) add("label", path, clean(el.alt), el);
        return;
      }
      if (el.localName === "a" && /^https?:/.test(el.href)) add("link", path, el.href, el);
      if (el.localName === "time" && el.dateTime && el.dateTime !== textOf(el)) add("date", path, el.dateTime, el);
      if (textDone) return inner(el, path, true);
      const own = clean(kids(el).filter((c) => c.nodeType === Node.TEXT_NODE).map((c) => c.data).join(" "));
      // Working out the drawn text is slow, so for plain wrappers only check that there is some.
      const text = own || roots.length > 1 ? fullText(el) : clean(el.textContent);
      if (!text) {
        const label = clean(el.getAttribute("aria-label") || el.title);
        // Star ratings are often only a class name, such as "star-rating Three".
        const stars = /(^|[\s_-])(rating|stars?)([\s_-]|$)/i.test(el.className) &&
          String(el.className).split(/[\s_-]+/).find((w) => /^([0-5]|one|two|three|four|five)$/i.test(w));
        if (label || stars) { add("text", path, label || stars, el); return inner(el, path, true); }
        return inner(el, path, false);
      }
      // "5 points by <a>Asha</a>" stays together, but a lone "by" or "|" between parts is dropped.
      const mixed = own && !(JOINER.test(own) && kids(el).some((c) => c.nodeType === Node.ELEMENT_NODE && textOf(c)));
      if (mixed) add("text", path, text, el);
      inner(el, path, mixed);
    };
    els.forEach((el, i) => visit(el, i ? `+${i}` : "", false));
    return record;
  }

  function findLists() {
    const groups = new Map();
    const alone = new Map(); // only children, such as the last product in a grid, by where they are
    for (const parent of roots.flatMap((r) => [r, ...r.querySelectorAll("*")])) {
      if (!parent.children.length || SKIP_TAGS.has(parent.localName) || parent.localName === "svg") continue;
      if (parent.children.length === 1) {
        const path = pathOf(parent);
        if (!alone.has(path)) alone.set(path, []);
        alone.get(path).push(parent.children[0]);
        continue;
      }
      for (const group of groupChildren(parent)) {
        const known = groups.get(group.key);
        if (known) known.items.push(...group.items);
        else groups.set(group.key, group);
      }
    }
    const candidates = [];
    for (const group of groups.values()) {
      const extra = group.pattern ? [] : (alone.get(group.path) || []).filter((el) => el.localName === group.lead.localName &&
        (group.common ? el.classList.contains(group.common) : overlap(shape(el), shape(group.lead)) >= 0.5));
      if (extra.length) {
        group.items = [...group.items, ...extra.map((el) => [el])]
          .sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
      }
      if (group.items.length < 3) continue;
      group.area = 0;
      for (const els of group.items) {
        for (const el of els) { const r = el.getBoundingClientRect(); group.area += r.width * r.height; }
      }
      group.score = Math.log2(group.items.length + 1) * Math.sqrt(group.area);
      if (group.area > 5000) candidates.push(group);
    }
    const best = candidates.sort((a, b) => b.score - a.score).slice(0, 40);
    for (const group of best) {
      const sample = some(group.items, 10).map((els) => readItem(els));
      const counts = {};
      sample.forEach((r) => Object.keys(r).forEach((k) => (counts[k] = (counts[k] || 0) + 1)));
      const usual = new Set(Object.keys(counts).filter((k) => counts[k] >= sample.length / 2));
      const fit = sample.reduce((sum, r) => sum + overlap(new Set(Object.keys(r)), usual), 0) / sample.length;
      const length = median(sample.map((r) => Object.values(r).flat().join(" ").length));
      group.score *= Math.min(usual.size, 8) * fit;
      if (length < 3) group.score = 0;
      group.weak = !!within(group.lead, SITE_AREAS);
      if (group.weak) group.score *= 0.15;
      if (/^(p|h[1-6]|span)$/.test(group.lead.localName)) group.score *= 0.3;
      group.fields = usual.size;
      group.even = fit >= 0.6 && [...usual].some((k) => /^(link|image)/.test(k));
      group.sample = clean(Object.entries(sample[0]).filter(([k]) => /^(text|label)/.test(k)).flatMap(([, v]) => v).join(" · ")).slice(0, 90);
    }
    // Prefer products over the sections that hold them: a section is mostly made of smaller repeated items.
    const lists = best.filter((g) => g.score > 0).sort((a, b) => b.score - a.score).slice(0, 12);
    for (const outer of lists) {
      const holders = new Set(outer.items.flat());
      const innerList = lists.find((g) => {
        if (g === outer || g.items.length < outer.items.length * 2 || g.fields < 2 || !g.even) return false;
        const held = g.items.filter(([el]) => { for (let e = up(el); e; e = up(e)) if (holders.has(e)) return true; return false; });
        return held.length >= outer.items.length * 2 && g.area >= outer.area * 0.5;
      });
      if (innerList) outer.score *= 0.3;
    }
    return lists.sort((a, b) => b.score - a.score);
  }

  let chosen = null; // the list being read, remembered while the page scrolls
  function itemsOf(list) {
    const parents = [...new Set(all(list.selector).map((e) => e.parentNode))].filter((p) => pathOf(p) === list.path);
    return parents.flatMap((p) => (p.children.length === 1 && !list.pattern ? [[p.children[0]]]
      : groupChildren(p).filter((g) => g.key === list.key).flatMap((g) => g.items)));
  }
  function readItems(options) {
    let items = chosen ? itemsOf(chosen) : [];
    if (!items.length && chosen && recycler) return { ...chosen, records: [], hints: {} }; // blank for a moment, so don't switch to another list
    if (!items.length) {
      const lists = findLists();
      const list = lists.find((l) => l.key === options.listKey) || lists.find((l) => !l.weak);
      if (!list) return null;
      chosen = {
        key: list.key, path: list.path, score: list.score, pattern: list.pattern,
        selector: list.lead.localName + (list.common ? `.${CSS.escape(list.common)}` : ""),
      };
      items = list.items;
    }
    const hints = {};
    const records = asSeen(items.slice(0, 50000), (els) => els[0]).map((els) => placed(readItem(els, hints), els[0])).filter((r) => Object.keys(r).length);
    return markStill({ key: chosen.key, score: chosen.score, records, hints }, items[0]?.[0]);
  }

  // ---------------------------------------------------------------- data the user picked on the page

  function readCustom({ fields }) {
    const read = (el, mode) => {
      if (mode === "link") return (within(el, "a[href]") || el.querySelector("a[href]"))?.href || "";
      if (mode === "image") {
        const img = el.matches("img") ? el : el.querySelector("img");
        return img ? imageUrl(img) : getComputedStyle(el).backgroundImage.match(/url\("(.+)"\)/)?.[1] || "";
      }
      if (el.matches("img")) return clean(el.alt);
      if (el.matches("input,textarea,select")) return el.value;
      return fullText(el) || clean(el.getAttribute("aria-label") || el.title);
    };
    const matches = fields.map((f) => {
      let found;
      try { found = all(f.selector); } catch { throw new Error(`"${f.selector}" is not a valid CSS selector.`); }
      const shown = found.filter(visible);
      return shown.length ? shown : found;
    });
    // The first field that appears more than once decides what one row is.
    const lead = Math.max(0, matches.findIndex((m) => m.length > 1));
    const anchors = matches[lead] = asSeen(matches[lead]);
    if (!anchors.length) return { columns: fields.map((f) => f.name), rows: [] };

    // An item's box is the largest element around the anchor that holds no other anchor.
    const holds = new Map();
    for (const el of anchors) for (let e = el; e; e = up(e)) holds.set(e, (holds.get(e) || 0) + 1);
    const boxes = new Map();
    anchors.forEach((el, row) => {
      let box = el;
      while (up(box) && holds.get(up(box)) === 1) box = up(box);
      boxes.set(anchors.length === 1 ? document.documentElement : box, row);
    });
    const columns = fields.map((f, i) => {
      if (i === lead) return anchors.map((el) => read(el, f.mode));
      if (matches[i].length === 1 && anchors.length > 1) {
        const only = matches[i][0];
        let shared = true;
        for (let e = only; e; e = up(e)) if (boxes.has(e)) shared = false;
        if (shared) return anchors.map(() => read(only, f.mode)); // such as the page title
      }
      // Puts every match with the item that owns the element around it. Returns null if none could be placed.
      const place = (owners) => {
        const grouped = anchors.map(() => []);
        for (const el of matches[i]) {
          for (let e = el; e; e = up(e)) if (owners.has(e)) { grouped[owners.get(e)].push(el); break; }
        }
        return grouped.some((g) => g.length) ? grouped : null;
      };
      let grouped = place(boxes);
      if (!grouped) {
        // Items can be spread over neighbours, such as a second table row. Those belong to the item before them,
        // unless the first item has some in front of it and the last one has none after it.
        const owners = { nextElementSibling: new Map(), previousElementSibling: new Map() };
        for (const [side, map] of Object.entries(owners)) {
          for (const [box, row] of boxes) {
            const kinds = [];
            for (let e = box[side]; e && !boxes.has(e) && !map.has(e); e = e[side]) {
              const kind = `${e.localName}.${classesOf(e).join(".")}`;
              if (kinds.includes(kind) && kinds[kinds.length - 1] !== kind) break; // the start of another item, one that lacks the first pick
              kinds.push(kind);
              map.set(e, row);
            }
          }
        }
        const after = place(owners.nextElementSibling);
        const before = place(owners.previousElementSibling);
        grouped = before?.[0].length && !after?.[anchors.length - 1].length ? before : after || before;
      }
      if (!grouped) {
        // No structure to go by. Go by order, which is only safe when there is one for each item.
        if (matches[i].length === anchors.length) grouped = matches[i].map((el) => [el]);
        else {
          grouped = anchors.map(() => []);
          let row = -1;
          for (const el of matches[i]) {
            while (row + 1 < anchors.length && anchors[row + 1].compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) row++;
            if (row >= 0) grouped[row].push(el);
          }
        }
      }
      return grouped.map((g) => g.map((el) => read(el, f.mode)).filter(Boolean).join(" | "));
    });
    return markStill({ columns: fields.map((f, i) => f.name || `Field ${i + 1}`), rows: anchors.map((el, r) => placed(columns.map((c) => c[r]), el)) }, anchors[0]);
  }

  // ---------------------------------------------------------------- data behind the page (JSON)

  const isObject = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

  // Turns nested data into flat columns: { offers: { price: 5 } } becomes { "offers.price": "5" }.
  function flatten(value, depth = 4, prefix = "", out = {}) {
    for (const [key, v] of Object.entries(value)) {
      if (key.startsWith("@") || key.startsWith("__")) continue;
      const name = prefix ? `${prefix}.${key}` : key;
      if (v === null || v === undefined || v === "") continue;
      if (Array.isArray(v)) {
        const parts = v.map((x) => (isObject(x) ? x.text ?? x.name ?? x.title ?? x.label ?? x.value ?? x.url : x)).filter((x) => x !== undefined && x !== null && typeof x !== "object");
        if (parts.length) out[name] = clean(parts.join(/^runs$/.test(key) ? "" : " | "));
      } else if (isObject(v)) { if (depth > 1) flatten(v, depth - 1, name, out); }
      else out[name] = clean(v);
    }
    return out;
  }

  // Finds lists of similar records inside any JSON. sources: [{ name, text }]
  function dataTables(sources) {
    const found = new Map();
    let budget = 400000;
    const consider = (list, name, path) => {
      const flat = list.filter(isObject).map((o) => flatten(o));
      const counts = {};
      flat.forEach((o) => Object.keys(o).forEach((k) => (counts[k] = (counts[k] || 0) + 1)));
      const keys = Object.keys(counts).filter((k) => counts[k] >= Math.max(2, flat.length * 0.2)).slice(0, 60);
      if (keys.length < 2) return;
      const rows = flat.map((o) => keys.map((k) => o[k] ?? "")).filter((r) => r.some(Boolean));
      const wordy = rows.slice(0, 30).flat().filter((v) => /\p{L}{3}/u.test(v) && !/^https?:|^[\w-]{20,}$/.test(v)).length / Math.min(rows.length, 30);
      const id = `${name}|${path}`;
      const old = found.get(id);
      if (old && old.keys.join() === keys.join()) {
        const seen = new Set(old.rows.map((r) => JSON.stringify(r)));
        old.rows.push(...rows.filter((r) => !seen.has(JSON.stringify(r))));
        old.score = old.rows.length * Math.min(keys.length, 12) * (0.2 + wordy);
      } else found.set(old ? `${id}#${found.size}` : id, { name, path, keys, rows, score: rows.length * Math.min(keys.length, 12) * (0.2 + wordy) });
    };
    const walk = (v, name, path, depth) => {
      if (depth > 16 || budget-- < 0 || v === null || typeof v !== "object") return;
      const values = Object.values(v);
      const records = values.filter(isObject);
      if (records.length >= 3 && records.length >= values.length * 0.7) {
        const keySets = records.slice(0, 8).map((r) => new Set(Object.keys(r)));
        const alike = keySets.reduce((s, k) => s + overlap(k, keySets[0]), 0) / keySets.length;
        if (Array.isArray(v) || alike > 0.6) consider(values, name, path);
      }
      for (const [k, child] of Object.entries(v)) {
        if (child && typeof child === "object") walk(child, name, Array.isArray(v) || /^\d+$/.test(k) ? path : path ? `${path}.${k}` : k, depth + 1);
      }
    };
    for (const { name, text } of sources) {
      try { walk(JSON.parse(text), name, "", 0); } catch { /* not JSON after all */ }
    }
    return [...found.values()].sort((a, b) => b.score - a.score).slice(0, 8).map(({ name, path, keys, rows }) => {
      let shared = keys[0].split(".").slice(0, -1);
      while (shared.length && !keys.every((k) => k.startsWith(`${shared.join(".")}.`))) shared.pop();
      const cut = shared.length ? shared.join(".").length + 1 : 0;
      const label = path.split(".").filter((p) => !/^(data|props|pageProps|edges|nodes|items|results|contents)$/.test(p)).pop() || path.split(".").pop() || "records";
      return { title: `${label} (${name})`, columns: keys.map((k) => k.slice(cut)), rows };
    });
  }

  function embeddedJson() {
    const sources = [];
    // Pulls the JSON out of scripts such as: window.__STATE__ = {...};
    const objectAt = (code, from) => {
      let depth = 0, quoted = false;
      for (let i = from; i < code.length; i++) {
        const c = code[i];
        if (quoted) { if (c === "\\") i++; else if (c === '"') quoted = false; }
        else if (c === '"') quoted = true;
        else if (c === "{" || c === "[") depth++;
        else if ((c === "}" || c === "]") && --depth === 0) return code.slice(from, i + 1);
      }
      return "";
    };
    for (const script of all("script:not([src])")) {
      const code = script.textContent;
      if (/json/i.test(script.type)) { sources.push({ name: script.id || "page data", text: code }); continue; }
      if (code.length < 200) continue;
      for (const m of code.matchAll(/(?:window\.|self\.|var |let |const )([\w$.]+)\s*=\s*(?=[{[]\s*["{[])/g)) {
        const text = objectAt(code, m.index + m[0].length);
        if (text.length > 200) sources.push({ name: m[1], text });
      }
    }
    return sources;
  }

  const readers = {
    items: readItems, custom: readCustom, tables: readTables, text: readText,
    links: readLinks, images: readImages, contacts: readContacts, details: readDetails,
    headings: () => all("h1,h2,h3,h4,h5,h6").filter(visible).map((h) => [h.localName.toUpperCase(), fullText(h)]).filter((r) => r[1]),
    data: () => dataTables(embeddedJson()),
  };
  function snapshot(options) {
    refreshRoots();
    const raw = {};
    for (const type of options.types) if (readers[type]) raw[type] = readers[type](options);
    return raw;
  }

  // ---------------------------------------------------------------- loading everything

  function settle(quiet = 150, longest = 1500) {
    return new Promise((resolve) => {
      let timer = setTimeout(finish, quiet);
      const limit = setTimeout(finish, longest);
      const watcher = new MutationObserver(() => { clearTimeout(timer); timer = setTimeout(finish, quiet); });
      roots.forEach((r) => watcher.observe(r, { childList: true, subtree: true, characterData: true }));
      function finish() { watcher.disconnect(); clearTimeout(timer); clearTimeout(limit); resolve(); }
    });
  }
  const pageText = () => (roots.length === 1 ? document.body?.innerText || "" : textOf(document.body || document.documentElement));
  const LOADING = ["spinner", "skeleton", "loading", "loader", "shimmer"].flatMap((w) => [`[class*="${w}" i]`, `[id*="${w}" i]`, `img[src*="${w}" i]`])
    .concat('[aria-busy="true"]', "[role=progressbar]:not([aria-valuenow])").join();
  const busy = () => all(LOADING).some((el) => el.getBoundingClientRect().height > 5 && visible(el));

  // Pages neither draw nor load more while they are hidden, so wait until the user is back. Returns how long that took.
  async function whenShown(job) {
    if (!document.hidden) return 0;
    const since = Date.now(), note = job.note;
    job.note = "paused while the page is hidden. Go back to it to continue";
    while (document.hidden && !job.stop) await sleep(250);
    job.note = note;
    job.deadline += Date.now() - since;
    return Date.now() - since;
  }

  async function ready(job, options) {
    let began = Date.now();
    while (document.readyState === "loading" && Date.now() - began < 10000) await sleep(100);
    let size = -1, since = Date.now();
    while (Date.now() - began < 12000) {
      const paused = options.reach === "now" ? 0 : await whenShown(job);
      began += paused;
      since += paused;
      await settle(250, 1200);
      refreshRoots();
      const now = pageText().length;
      if (now !== size) { size = now; since = Date.now(); }
      const drawn = size > 50 || document.images.length > 2 || document.querySelector("canvas,input:not([type=hidden])");
      if (drawn && !busy()) return;
      if (Date.now() - since > 3000) return; // nothing more is coming
    }
  }

  // Tells apart pages that need the user: a sign-in form, a human check, or a refusal.
  function pageState() {
    if (/pdf/.test(document.contentType)) return "pdf";
    const text = pageText();
    if (text.length < 2500) {
      if (/(verify|confirm|prove) (that )?you('| a)re (a )?(human|not a robot)|are you a (human|robot)|i.m not a robot|unusual (traffic|activity)|complete the (captcha|security check)|checking (your browser|if the site connection)|press (&|and) hold|enable javascript and cookies to continue/i.test(text) ||
        /^just a moment/i.test(document.title)) return "check";
      if (/access (to this page has been )?denied|request (was |has been )?blocked|403 forbidden|too many requests/i.test(`${document.title} ${text}`) && text.length < 1200) return "refused";
      if (text.length < 1500 && all("input[type=password]").some(visible)) return "signin";
    }
    return "ok";
  }

  const pressed = new WeakSet();
  const isLoose = (el) => el.localName !== "a" || !el.getAttribute("href") || /^(#|javascript:)/i.test(el.getAttribute("href"));
  function buttons() {
    return all("button,[role=button],a,input[type=button],summary").filter((el) =>
      !pressed.has(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true" && !el.hasAttribute("aria-haspopup") && isLoose(el));
  }
  const labelOf = (el) => clean(el.innerText || el.value || el.getAttribute("aria-label") || el.title);

  // Opens folded parts: <details> and "Read more" buttons.
  function unfold() {
    all("details:not([open])").forEach((d) => { if (!within(d, SITE_AREAS)) d.open = true; });
    const found = buttons().filter((el) => (el.textContent || el.value || "").length < 60).map((el) => ({ el, label: labelOf(el) })).filter(({ el, label }) =>
      label.length <= 30 && /^[….\s]*(read|show|see|view|continue) ?(more|full|reading|all text)?\b[….\s]*$|^[….]*\s*more[….]*$/i.test(label) &&
      /more|full|continue|all/i.test(label) && visible(el) && !within(el, SITE_AREAS));
    let count = 0;
    for (const { el, label } of found.slice(0, 150)) {
      // A lone "Show more" usually loads more items, so it is left for the end of the page, where it can be pressed again
      // and again. One that follows words in the same line, or starts with "…", unfolds that text.
      const folds = /read|full|text|^[….]/i.test(label) || [...up(el).childNodes].some((n) => n.nodeType === Node.TEXT_NODE && clean(n.data).length > 10);
      if (!folds && found.filter((f) => f.label === label).length === 1) continue;
      pressed.add(el);
      el.click();
      count++;
    }
    return count;
  }

  function findLoadMore() {
    const wanted = /^(load|show|view|see|display|get)\s+(\d+\s+)?(more|additional|older|next)\b.{0,25}$|^(load|show) all\b.{0,20}$|^more\s+(results|items|posts|products|comments|stories|jobs)$|^और\s/i;
    const place = (el) => el.getBoundingClientRect();
    return buttons().filter((el) => (el.textContent || el.value || "").length < 80 && visible(el) && !within(el, "nav,header,[role=navigation]") &&
      (wanted.test(labelOf(el)) || (/^more\W*$/i.test(labelOf(el)) && place(el).bottom > -innerHeight)))
      .sort((a, b) => place(b).bottom - place(a).bottom)[0];
  }

  function scrollers() {
    const doc = document.scrollingElement || document.documentElement;
    const inner = all("*").filter((el) => el !== doc && el.scrollHeight > el.clientHeight + 100 && el.clientHeight > 150 && el.clientWidth > 200 &&
      /auto|scroll|overlay/.test(getComputedStyle(el).overflowY) && !within(el, "nav,aside,[role=navigation]"))
      .sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight).slice(0, 3);
    return doc.scrollHeight > innerHeight + 20 ? [doc, ...inner] : inner.length ? inner : [doc];
  }

  // Two drawn frames: enough for a page to answer a scroll, and longer when the computer is busy.
  const drawn = () => new Promise((resolve) => {
    const late = setTimeout(resolve, 1000);
    requestAnimationFrame(() => requestAnimationFrame(() => { clearTimeout(late); resolve(); }));
  });
  // What is drawn at these heights of the part of el that is on screen (0 is its top, 1 its bottom): a row, a card or a picture.
  function drawnAt(el, heights) {
    const box = el === document.scrollingElement ? { left: 0, right: innerWidth, top: 0, bottom: innerHeight } : el.getBoundingClientRect();
    const top = Math.max(0, box.top), height = Math.min(innerHeight, box.bottom) - top;
    const find = (x, y) => {
      let stack = document.elementsFromPoint(x, y);
      for (let shadow = stack[0] && shadowOf(stack[0]); shadow;) {
        const inside = shadow.elementsFromPoint(x, y);
        shadow = inside[0] && !stack.includes(inside[0]) ? shadowOf(inside[0]) : null;
        stack = [...inside, ...stack];
      }
      return stack.find((e) => e !== el && (e.matches("img,video,canvas") ||
        (e.getBoundingClientRect().height < height * 0.9 && !/^((loading|please wait)[\s.…]*)?$/i.test(textOf(e)))));
    };
    return heights.map((h) => [0.5, 0.35, 0.65].map((w) => find(box.left + (box.right - box.left) * w, top + height * h)).find(Boolean));
  }

  async function scrollThrough(el, job, onStep) {
    const height = () => (el === document.scrollingElement ? innerHeight : el.clientHeight);
    const go = (top) => el.scrollTo({ top, behavior: "instant" });
    await whenShown(job);
    if (el !== document.scrollingElement) el.scrollIntoView({ block: "center", behavior: "instant" });
    go(0);
    await drawn();
    let added = 0, changes = 0, calm = 0, idle = 0, byButton = false, slowest = 0;
    let careful = false, blanks = 0, spinners = true;
    const patience = job.paged ? 500 : el.scrollHeight > height() * 1.5 ? 2500 : 1500; // pages with a Next button rarely load more by themselves
    const watcher = new MutationObserver((list) => list.forEach((m) => { changes++; added += [...m.addedNodes].filter((n) => clean(n.textContent) || n.querySelector?.("img")).length; }));
    roots.forEach((r) => watcher.observe(r, { childList: true, subtree: true, characterData: true }));

    // A few rows from the top. If most are gone after scrolling, or hold other words further down, this list recycles its rows.
    const depth = (e) => e.getBoundingClientRect().top + el.scrollTop;
    const witnesses = [drawnAt(el, [0.55, 0.65, 0.75, 0.85, 0.95]).filter(Boolean), chosen ? itemsOf(chosen).slice(0, 3).flat() : [],
      ...all("table").slice(0, 3).map((t) => [...t.rows].slice(1, 4))].map((g) => [...new Set(g)].map((e) => ({ e, text: textOf(e), was: depth(e) })));
    const gone = ({ e, text, was }) => !e.isConnected || (Math.abs(depth(e) - was) > height() / 2 && textOf(e) !== text);
    const recycles = () => !careful && witnesses.some((g) => g.length > 1 && g.filter(gone).length > g.length / 2);

    // Waits for the page to answer a scroll.
    const follow = async () => {
      await drawn();
      // Move quickly while nothing on the page reacts to scrolling, and carefully when something does.
      if (changes || calm < 3) await settle(careful ? 30 : 100, 900);
      calm = changes ? 0 : calm + 1;
      // Recycled rows can come late, from a slow page or server. Give blank areas time to fill, unless they stay blank anyway.
      for (const end = Date.now() + 4000; careful && !job.stop; await settle(60, 300)) {
        const full = [[0.06, 0.19, 0.32, 0.45], [0.55, 0.68, 0.81, 0.94]].every((half) => drawnAt(el, half).filter(Boolean).length > 1);
        if (full) blanks = 0;
        if ((full || blanks > 1) && !(spinners && busy())) break;
        if (Date.now() > end) {
          if (!full) blanks++;
          if (full || blanks > 2) spinners = false;
          break;
        }
      }
    };
    // Reads a recycling list again from the top, in half-screen steps. That way every row is seen twice.
    const startOver = async () => {
      careful = true;
      recycler = el;
      go(0);
      await follow();
      chosen = null; // choose the list again, now that the top is back
      onStep(true);
    };
    const grew = async (before, wait) => {
      const began = Date.now();
      for (let end = began + wait, nudged = false; Date.now() < end && !job.stop; await sleep(80)) {
        if (el.scrollHeight > before + 5 || (added > 0 && el.scrollTop + height() < el.scrollHeight - 5)) {
          slowest = Math.max(slowest, Date.now() - began);
          await settle(120, 1200);
          return true;
        }
        if (!nudged && end - Date.now() < wait / 2) { nudged = true; go(el.scrollTop - 150); await sleep(60); go(el.scrollHeight); }
        if (busy() && end - Date.now() < 200 && wait < 6000) { end += 6000 - wait; wait = 6000; }
      }
      return false;
    };
    try {
      while (!job.stop && Date.now() < job.deadline) {
        await whenShown(job);
        const top = el.scrollTop, before = el.scrollHeight;
        changes = 0;
        go(top + height() * (careful ? 0.5 : 0.85));
        await follow();
        if (recycles()) { await startOver(); continue; }
        unfold();
        onStep();
        job.note = `scrolling ${Math.min(100, Math.round(((el.scrollTop + height()) / el.scrollHeight) * 100))}%`;
        if (el.scrollTop > top + 1 && el.scrollTop + height() < el.scrollHeight - 5) continue;
        // At the end: wait for more to load by itself, then look for a "Load more" button.
        // Once a button has loaded more, go straight for the button again.
        added = 0;
        if (await grew(before, byButton ? 150 : Math.max(patience, Math.min(8000, slowest * 3)))) continue;
        if (document.hidden) continue; // nothing loads while the page is hidden, so this may not be the end
        if (recycles()) { await startOver(); continue; } // some lists only redraw once the scrolling stops
        const more = findLoadMore();
        if (!more && byButton) { byButton = false; continue; }
        if (!more) break;
        const size = el.scrollHeight;
        added = 0;
        more.click();
        job.note = "loading more";
        for (const end = Date.now() + 8000; Date.now() < end && !added && el.scrollHeight <= size + 5;) await sleep(80);
        await settle(150, 1500);
        onStep();
        const grown = el.scrollHeight > size + 5;
        byButton = grown;
        idle = grown ? 0 : idle + 1;
        if (!grown && (!added || idle > 3)) pressed.add(more); // this button does nothing useful
      }
    } finally { watcher.disconnect(); }
  }

  // ---------------------------------------------------------------- one full read of this page

  let job = null;
  function isMinorFrame() {
    return innerWidth * innerHeight < 40000 || /(^|\.)(doubleclick|googlesyndication|adservice|adnxs|taboola|outbrain|criteo|amazon-adsystem)\./i.test(location.hostname);
  }
  async function read(options, current) {
    if (window !== window.top && isMinorFrame()) return { state: "minor", raw: {} };
    await ready(current, options);
    const page = { title: clean(document.title) || location.hostname, url: location.href };
    const state = pageState();
    if (state !== "ok") return { state, raw: {}, page };

    chosen = recycler = null;
    let removed = 0;
    const watcher = new MutationObserver((list) => list.forEach((m) => m.removedNodes.forEach((n) => { removed += (n.textContent || "").length; })));
    roots.forEach((r) => watcher.observe(r, { childList: true, subtree: true }));
    if (options.reach !== "now") { if (unfold()) await settle(); }
    let raw = snapshot(options);
    // Some pages show little more than a header at first, or add their lists later. If so, give the rest time to appear.
    const thin = () => clean(pageText()).split(" ").length < 60 && !document.querySelector("canvas");
    const wanted = options.types.filter((t) => /^(items|tables|custom)$/.test(t));
    const waiting = () => (wanted.length ? !wanted.some((t) => countRows({ [t]: raw[t] })) : thin());
    for (const began = Date.now(); options.reach !== "now" && waiting() && !current.stop;) {
      if (Date.now() - began > (thin() && !countRows(raw) ? options.patience || 10 : 3) * 1000) break;
      current.note = "waiting for the page to fill in";
      await settle(300, 600);
      raw = snapshot(options);
    }
    current.note = "";
    current.rows = countRows(raw);
    current.paged = options.reach === "pages" && !!findNext();
    if (options.reach !== "now") {
      const from = scrollY;
      let steps = 0, recycles = false, early = null;
      removed = 0;
      // Some lists keep only what is on screen and delete the rest, so those are collected while scrolling.
      const onStep = (again) => {
        if (again || removed > 200) recycles = true;
        if (!recycles && ++steps > 3) return;
        const now = snapshot(options);
        if (again) { early = early ? merge([early, raw]) : raw; raw = now; } else raw = merge([raw, now], false, stitch);
        current.rows = countRows(raw);
      };
      for (const el of scrollers()) await scrollThrough(el, current, onStep);
      // The real list may have appeared after the first look.
      if (options.types.includes("items") && !options.listKey && !recycles) {
        const lists = findLists().filter((l) => !l.weak);
        const old = lists.find((l) => l.key === chosen?.key);
        if (lists[0] && lists[0] !== old && lists[0].score > (old?.score || 0) * 1.5) chosen = null;
      }
      const last = snapshot(options);
      raw = recycles ? merge([raw, last], false, stitch) : last;
      if (early) raw = merge([raw, early], false, fillIn); // rows that were there at first but never came back
      scrollTo({ top: from, behavior: "instant" });
    }
    watcher.disconnect();
    current.rows = countRows(raw);
    return { state: "ok", raw, page, cut: Date.now() >= current.deadline && !current.stop };
  }
  function start(options) {
    const current = job = { done: false, stop: false, error: "", rows: 0, note: "", deadline: Date.now() + (options.maxSeconds || 240) * 1000 };
    read(options, current).then((r) => { current.result = r; }, (e) => { current.error = e.message || String(e); }).finally(() => { current.done = true; });
    return true;
  }
  const poll = () => job && { done: job.done, error: job.error, rows: job.rows, note: job.note };
  const take = () => { const result = job?.result; job = null; return result || null; };
  const stop = () => { if (job) job.stop = true; return true; };

  // ---------------------------------------------------------------- next page

  function findNext() {
    refreshRoots();
    const PAGER = '[class*="pagin" i],[class*="pager" i],[class*="page-nav" i],[id*="pagin" i],[aria-label*="pagin" i],[aria-label*="page navigation" i],[data-testid*="pagin" i]';
    const SLIDES = '[class*="carousel" i],[class*="slider" i],[class*="swiper" i],[class*="slick" i],[class*="gallery" i],[aria-roledescription=carousel]';
    const WORD = /^(next|next page|older|older posts|older entries|more results|अगला|आगे|siguiente|suivant|weiter|nächste|próxim[ao]|avanti|volgende|次へ|次のページ|下一页|下一頁|다음|далее|следующая)\s*[›»→>⟩❯]*$/i;
    const ARROW = /^[›»→>⟩❯]+$/;
    const usable = (el) => visible(el) && !el.disabled && el.getAttribute("aria-disabled") !== "true" &&
      !/(^|[\s_-])disabled([\s_-]|$)/i.test(`${el.getAttribute("class") || ""} ${up(el)?.getAttribute("class") || ""}`) && !within(el, SLIDES);
    const here = location.href.split("#")[0];
    const options = [];
    for (const el of all("a,button,[role=button],[role=link],input[type=submit],input[type=button]")) {
      const label = clean(el.innerText || el.value || el.querySelector("img")?.alt);
      const spoken = clean(el.getAttribute("aria-label") || el.title);
      const inPager = !!within(el, PAGER);
      let score = 0;
      if (el.rel && /\bnext\b/.test(el.rel)) score = 6;
      else if (WORD.test(label)) score = 4;
      else if (/^(go to )?(the )?next( page)?$/i.test(spoken)) score = 4;
      else if (ARROW.test(label) && inPager) score = 3;
      if (!score || !usable(el)) continue;
      if (el.localName === "a" && el.href && el.href.split("#")[0] === here && !/^(#|javascript:)/i.test(el.getAttribute("href"))) continue;
      options.push({ el, score: score + (inPager ? 3 : 0) });
    }
    if (options.length) return options.sort((a, b) => b.score - a.score)[0].el;
    // Only numbers: go to the one after the current page.
    for (const pager of all(PAGER)) {
      const current = pager.querySelector('[aria-current]:not([aria-current="false"]),.active,.current,.selected');
      const number = parseInt(current?.innerText, 10);
      const next = number && [...pager.querySelectorAll("a,button")].find((el) => clean(el.innerText) === String(number + 1) && usable(el));
      if (next) return next;
    }
    return document.querySelector("link[rel=next][href]");
  }
  function next() {
    const el = findNext();
    if (!el) return null;
    const href = /^https?:/.test(el.href || "") ? el.href : "";
    if (el.localName === "link") return { href, clicked: false };
    el.scrollIntoView({ block: "center", behavior: "instant" });
    // Clicked a moment later so this call can still answer if the page goes away.
    setTimeout(() => el.click(), 30);
    return { href, clicked: true };
  }
  // Changes when the page shows something else, or was opened anew with the same content.
  function fingerprint() {
    refreshRoots();
    let hash = 0;
    const text = pageText();
    for (let i = 0; i < text.length; i++) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return `${performance.timeOrigin}:${text.length}:${hash}`;
  }

  // ---------------------------------------------------------------- joining and tidying (no page needed)

  const remembered = (key) => {
    const known = new WeakMap();
    return (r) => { if (!known.has(r)) known.set(r, key(r)); return known.get(r); };
  };
  // What makes two items the same: their words and links. Images are left out because they load late.
  const itemKey = remembered((r) => JSON.stringify(Object.entries(r).filter(([k]) => !/^(image|label|date)/.test(k)).sort()));
  // Their links alone, for items whose words keep changing, such as "5 seconds ago".
  const linkKey = remembered((r) => { const links = Object.entries(r).filter(([k]) => k.startsWith("link")); return links.length ? JSON.stringify(links) : itemKey(r); });
  const rowKey = remembered((r) => JSON.stringify(r));
  const distinct = (rows, key) => new Set(rows.map(key)).size === rows.length;

  // Three ways to add the rows of b to those of a. Repeats inside one part are always kept: they are real.
  // For another page or frame: whatever a did not have.
  function append(a, b, key) {
    const seen = new Set(a.map(key));
    return a.concat(b.filter((r) => !seen.has(key(r))));
  }
  // For the same page, scrolled further down: finds where the two overlap and adds what comes after that.
  // So rows that are exactly alike, but in different places of a long list, are all kept.
  function stitch(a, b, key, looseKey) {
    for (const keyOf of [key, looseKey]) {
      if (!b.length || !keyOf || (keyOf === looseKey && !distinct(b, keyOf))) break;
      const x = a.map(keyOf), y = b.map(keyOf);
      const least = Math.min(x.length, y.length);
      let head = 0, foot = 0; // rows that stay in place above and below the list, such as the page's heading
      if (!rowPlace.has(b[0])) {
        while (head < least && x[head] === y[head]) head++;
        while (foot < least - head && x[x.length - 1 - foot] === y[y.length - 1 - foot]) foot++;
      }
      const end = x.length - foot, size = y.length - foot - head;
      let best = head === end || !size ? { same: 0 } : null;
      for (let s = Math.max(head, end - 3 * size); s < end; s++) {
        let same = 0;
        while (same < size && s + same < end && x[s + same] === y[head + same]) same++;
        if (same < size && s + same < end) continue;
        const off = Math.abs((rowPlace.get(a[s]) || 0) - (rowPlace.get(b[head]) || 0));
        if (!best || off < best.off) best = { off, s, same };
      }
      if (!best) continue;
      // Places shift a little as such lists work out how tall their rows are, so keep them up to date.
      for (let i = 0; i < best.same; i++) if (rowPlace.has(b[head + i])) rowPlace.set(a[best.s + i], rowPlace.get(b[head + i]));
      return [...a.slice(0, end), ...b.slice(head + best.same, head + size), ...a.slice(end)];
    }
    return append(a, b, key);
  }
  // For an earlier look at the same page: puts rows that are missing in front of the row that followed them.
  function fillIn(a, b, key, looseKey) {
    const keyOf = looseKey && distinct(a, looseKey) ? looseKey : key;
    const has = new Set(a.map(keyOf)), inFront = new Map();
    let lost = [];
    for (const r of b) {
      if (!has.has(keyOf(r))) lost.push(r);
      else if (lost.length) { inFront.set(keyOf(r), lost); lost = []; }
    }
    return [...a.flatMap((r) => { const found = inFront.get(keyOf(r)) || []; inFront.delete(keyOf(r)); return [...found, r]; }), ...lost];
  }
  function merge(parts, separate = false, join = append) {
    const out = {};
    for (const raw of parts) {
      for (const [type, value] of Object.entries(raw)) {
        const old = out[type];
        if (!value) continue;
        const latest = (part) => join === stitch && still.has(part);
        const settled = (part) => join === fillIn && still.has(part);
        if (!old || latest(value)) out[type] = value;
        else if (settled(old)) continue;
        else if (type === "items") {
          if (separate) { if (value.score > old.score) out.items = value; continue; }
          const byKey = new Map(old.records.map((r) => [itemKey(r), r]));
          for (const r of value.records) { const same = byKey.get(itemKey(r)); if (same) for (const k in r) same[k] ||= r[k]; }
          out.items = { ...old, records: join(old.records, value.records, itemKey, linkKey), hints: { ...value.hints, ...old.hints } };
        } else if (type === "custom") {
          out.custom = separate && value.rows.length > old.rows.length ? value : separate ? old : { ...old, rows: join(old.rows, value.rows, rowKey) };
        } else if (type === "tables" || type === "data") {
          const tables = old.map((t) => { const copy = { ...t }; if (still.has(t)) still.add(copy); return copy; });
          value.forEach((t, i) => {
            const same = !separate && (tables[i]?.columns.join() === t.columns.join() ? tables[i] : tables.find((o) => o.title === t.title && o.columns.join() === t.columns.join()));
            if (same) same.rows = latest(t) ? t.rows : settled(same) ? same.rows : join(same.rows, t.rows, rowKey);
            else tables.push(t);
          });
          out[type] = tables;
        } else out[type] = join(old, value, rowKey);
      }
    }
    return out;
  }
  function countRows(raw) {
    return Object.entries(raw).reduce((n, [type, v]) => n + (!v ? 0 : type === "items" ? v.records.length : type === "custom" ? v.rows.length
      : type === "tables" || type === "data" ? v.reduce((s, t) => s + t.rows.length, 0) : v.length), 0);
  }

  const NAMES = [
    [/price|cost|amount|fare/, "Price"], [/discount|offer|saving/, "Discount"], [/author|byline|writer|username|hnuser|poster/, "Author"],
    [/date|published|posted|timestamp/, "Date"], [/rating|stars?/, "Rating"], [/reviews?/, "Reviews"], [/comments?/, "Comments"],
    [/title|headline|heading/, "Title"], [/company|employer/, "Company"], [/location|address/, "Location"], [/salary/, "Salary"],
    [/category|genre/, "Category"], [/language/, "Language"], [/brand/, "Brand"], [/name/, "Name"], [/description|summary|excerpt|snippet|desc/, "Description"],
    [/availability|instock|stock/, "Availability"], [/capital/, "Capital"], [/population/, "Population"], [/area/, "Area"],
    [/score|points|votes/, "Score"], [/views/, "Views"], [/likes/, "Likes"], [/rank/, "Rank"], [/tags?|keywords/, "Tags"],
    [/site|sitestr|source|domain|publisher/, "Source"], [/seller|vendor|shop/, "Seller"], [/shipping|delivery/, "Delivery"], [/duration|length/, "Duration"], [/quote/, "Quote"], [/email/, "Email"], [/phone/, "Phone"],
  ];
  const PRICE = /^(from |only )?([$€£₹¥₩₽]|rs\.?|inr|usd|eur|gbp)\s?\d[\d.,]*|^\d[\d.,\s]*([$€£₹¥₩₽]|usd|eur|gbp|inr|rs)$/i;
  const DATE = /^(on |posted )?(\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}|\d{4}-\d{2}-\d{2}.*|(mon|tue|wed|thu|fri|sat|sun)?[a-z]*,? ?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.? \d{1,2}(,? \d{4})?|\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?( \d{4})?|\d+ ?(s|sec|min|m|h|hour|d|day|week|w|month|mo|year|y)\w* ago|yesterday|today)$/i;
  const COUNT = /^[\d.,]+\s?[kmb]?\+?\s+(comment|review|rating|view|like|point|vote|answer|star|follower|download|photo)s?\b.{0,15}$/i;
  const words = (s) => String(s || "").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/).filter(Boolean);
  function guessName(values, hint = {}) {
    const filled = values.filter(Boolean);
    const mostly = (re) => filled.length > 0 && filled.filter((v) => re.test(v)).length >= filled.length * 0.7;
    if (mostly(PRICE)) return "Price";
    if (mostly(DATE)) return "Date";
    for (const names of hint.names || []) {
      const list = words(names);
      const match = NAMES.find(([re]) => list.some((w) => new RegExp(`^(${re.source})$`).test(w)));
      if (match) return match[1];
    }
    if (hint.heading) return "Title";
    return mostly(COUNT) ? `${capital(filled.find((v) => COUNT.test(v)).match(COUNT)[1].toLowerCase())}s` : "";
  }
  const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const pathOfColumn = (c) => c.key.slice(c.key.indexOf("|") + 1);

  // Uses text that is the same in every item. "Capital:" names the value after it, and "View details" says nothing.
  function useLabels(columns, count) {
    const texts = columns.filter((c) => c.kind === "text" || c.kind === "label").sort((a, b) => a.at - b.at);
    for (const c of texts) {
      const filled = c.values.filter(Boolean);
      if (filled.length < 4) continue;
      const name = filled[0].match(/^(\p{L}[^:：]{0,30}?)\s*[:：](?=\s|$)/u)?.[1];
      const rest = (v) => (v.startsWith(name) ? v.slice(name.length).match(/^\s*[:：]\s*(.*)$/s)?.[1] : undefined);
      if (name && filled.every((v) => rest(v) !== undefined)) {
        if (filled.some(rest)) {
          c.label = name;
          c.values = c.values.map((v) => v && rest(v));
        } else {
          c.drop = true;
          const next = texts[texts.indexOf(c) + 1];
          if (next) next.label = name;
        }
      } else if (filled.length >= count * 0.6 && new Set(filled).size === 1) {
        const link = columns.find((l) => l.kind === "link" && pathOfColumn(c).startsWith(pathOfColumn(l)));
        const only = link && texts.filter((t) => pathOfColumn(t).startsWith(pathOfColumn(link))).length === 1;
        if (c.kind === "label" || only) c.drop = true;
        if (only) {
          link.label = clean(filled[0].replace(/[^\p{L}\p{M}\p{N} ]/gu, " "));
          link.drop = /^(up ?vote|down ?vote|vote|hide|reply|report|flag|share|save|favou?rite|like|follow|star|watch|subscribe|sponsor|(log|sign) ?in|add to (cart|bag|basket|wishlist))$/i.test(link.label);
        }
      }
    }
    return columns.filter((c) => !c.drop);
  }

  // Turns raw items into a table: works out the columns, drops empty and repeated ones, and names them.
  function tidyItems({ records, hints }) {
    const order = [];
    for (const r of records) {
      let last = -1;
      for (const key of Object.keys(r)) {
        const at = order.indexOf(key);
        if (at < 0) order.splice(++last, 0, key); else last = at;
      }
    }
    let columns = [];
    for (const key of order) {
      const kind = key.split("|")[0];
      const lists = records.map((r) => r[key] || []);
      const sizes = new Set(lists.filter((l) => l.length).map((l) => l.length));
      const size = [...sizes][0];
      if (sizes.size === 1 && size > 1 && size <= 8 && records.length > 2) {
        for (let i = 0; i < size; i++) columns.push({ key, kind, part: i, at: hints[key]?.at[i] || 0, values: lists.map((l) => l[i] || "") });
      } else columns.push({ key, kind, part: 0, at: hints[key]?.at[0] || 0, values: lists.map((l) => (kind === "link" || kind === "image" ? l[0] || "" : [...new Set(l)].join(" | "))) });
    }
    const ACTION = /^(add to (cart|bag|basket|wishlist)|buy( now)?|view( details| more| product)?|(read|see|show|learn) more|more|details|share|save|like|reply|report|follow|compare|quick view|hide)$/i;
    const seen = new Set();
    columns = columns.filter((c) => {
      const filled = c.values.filter(Boolean);
      const id = c.values.join("\n");
      if (!filled.length || seen.has(id) || (records.length >= 10 && filled.length < 2)) return false;
      if (c.kind !== "link" && c.kind !== "image" && filled.every((v) => ACTION.test(v) || !/[\p{L}\p{N}]/u.test(v))) return false;
      return seen.add(id);
    });
    // Image descriptions are only useful when they say something no text column says.
    const spoken = columns.filter((c) => c.kind === "text");
    columns = columns.filter((c) => c.kind !== "label" || !spoken.some((t) => t.values.filter((v, i) => v && c.values[i] && (v.includes(c.values[i].slice(0, 20)) || c.values[i].includes(v))).length >= records.length / 2));

    columns = useLabels(columns, records.length);

    for (const c of columns) {
      const hint = hints[c.key] || {};
      c.size = hint.size || 0;
      c.linked = hint.linked;
      c.heading = hint.heading;
      if (c.kind === "text" || c.kind === "label") c.name = c.label ? capital(c.label) : guessName(c.values, hint);
      if (c.kind === "text" && !c.name) {
        const link = columns.find((l) => l.kind === "link" && l.part === c.part && pathOfColumn(l) === pathOfColumn(c));
        const urls = link?.values.filter(Boolean) || [];
        // Links such as /user/asha or /project/reviews say what the text is.
        const ends = new Set(urls.map((v) => v.split(/[?#]/)[0].split("/").pop()));
        if (urls.filter((v) => /[/?&](user|author|profile|member|people)s?[/=?]|\/@\w/i.test(v)).length > records.length / 2) c.name = "Author";
        else if (urls.length > 3 && ends.size === 1 && /^[a-z]{4,15}$/.test([...ends][0]) && !/^(item|index|show|view|page|detail)s?$/.test([...ends][0])) c.name = capital([...ends][0]);
      }
      if (c.kind === "date") c.name = "Exact date";
      if (c.kind === "image") c.name = "Image";
    }
    const texts = columns.filter((c) => c.kind === "text" || c.kind === "label");
    if (!texts.some((c) => /^(Title|Name|Quote)$/.test(c.name))) {
      const full = texts.filter((c) => c.values.filter(Boolean).length >= records.length * 0.8 && median(c.values.map((v) => v.length)) > 2);
      const largest = (list) => list.sort((a, b) => b.size - a.size)[0];
      const title = largest(full.filter((c) => !c.name && c.linked)) || largest(full.filter((c) => c.heading && /^(Company|Location|Category|Text|)$/.test(c.name))) ||
        largest(full.filter((c) => !c.name));
      if (title) title.name = "Title";
    }
    if (!texts.some((c) => c.name === "Description")) {
      const long = texts.filter((c) => !c.name && median(c.values.filter(Boolean).map((v) => v.length)) > 60)[0];
      if (long) long.name = "Description";
    }
    for (const c of columns) {
      if (c.kind !== "link") c.name ||= c.kind === "label" ? "Image text" : "Text";
      else {
        // Named after its own text, or after the text it is part of.
        const path = pathOfColumn(c);
        const known = texts.filter((t) => t.name && t.name !== "Text");
        const text = known.find((t) => pathOfColumn(t) === path && t.part === c.part) || known.find((t) => pathOfColumn(t).startsWith(`${path}>`)) || known.find((t) => path.startsWith(`${pathOfColumn(t)}>`));
        c.name = c.label ? `${capital(c.label)} link` : text ? `${text.name} link` : "Link";
      }
    }
    const main = columns.findIndex((c) => /^(Title|Name|Quote)$/.test(c.name));
    if (main > 0) columns.unshift(...columns.splice(main, 1));
    const used = {};
    const names = columns.map((c) => { used[c.name] = (used[c.name] || 0) + 1; return used[c.name] > 1 ? `${c.name} ${used[c.name]}` : c.name; });
    return { columns: names, rows: records.map((_, r) => columns.map((c) => c.values[r])) };
  }

  function finalize(raw, page, types) {
    const simple = {
      text: ["Page text", ["Type", "Text"]], headings: ["Headings", ["Level", "Heading"]], links: ["Links", ["Text", "URL"]],
      images: ["Images", ["Description", "URL"]], contacts: ["Emails and phones", ["Type", "Value"]],
      details: ["Page details", ["Name", "Value"]], screen: ["Text on screen", ["Screen", "Text"]],
    };
    const sections = [];
    const missing = [];
    for (const type of types) {
      const value = raw[type];
      const before = sections.length;
      if (type === "items" && value?.records.length) sections.push({ id: "items", title: "Items", ...tidyItems(value) });
      else if (type === "custom" && value?.rows.length) sections.push({ id: "custom", title: "Picked data", ...value });
      else if (type === "tables" || type === "data") {
        const word = type === "tables" ? "Table" : "Data";
        value?.forEach((t, i) => t.rows.length && sections.push({ id: `${word.toLowerCase()}-${i + 1}`, ...t, title: t.title || `${word} ${i + 1}` }));
      } else if (simple[type] && value?.length) sections.push({ id: type, title: simple[type][0], columns: simple[type][1], rows: value });
      if (sections.length === before) missing.push(type);
    }
    return { title: page.title, url: page.url, scrapedAt: new Date().toISOString(), sections, missing };
  }

  // ---------------------------------------------------------------- quick look, for the panel's counts

  function scan(fields = []) {
    refreshRoots();
    const lists = findLists();
    const tables = readTables();
    const text = pageText();
    const count = (selector) => { try { return all(selector).length; } catch { return 0; } };
    const strong = lists[0] && lists[0].items.length >= 4 && lists[0].fields >= 2 && !lists[0].weak;
    return {
      state: pageState(),
      lists: lists.slice(0, 6).map((l) => ({ key: l.key, count: l.items.length, sample: l.sample, weak: l.weak })),
      counts: {
        items: lists[0]?.items.length || 0, tables: tables.length, text: text ? clean(text).split(" ").length : 0,
        headings: readers.headings().length, links: readLinks().length, images: readImages().length, contacts: readContacts().length,
      },
      fields: fields.map((f) => count(f.selector)),
      drawn: all("canvas").some((c) => { const r = c.getBoundingClientRect(); return r.width * r.height > innerWidth * innerHeight * 0.2 && visible(c); }),
      suggest: tables.some((t) => t.rows.length >= 5 && t.columns.length >= 3) ? "tables" : strong ? "items" : "text",
    };
  }

  // Moves down one screen at a time, for reading text from screenshots.
  function screenStep(index) {
    const el = scrollers()[0];
    const height = el === document.scrollingElement ? innerHeight : el.clientHeight;
    const top = index * height * 0.9;
    el.scrollTo({ top, behavior: "instant" });
    return { more: top + height < el.scrollHeight - 5 && index < 60 };
  }

  globalThis.__webscrap = {
    start, poll, take, stop, next, fingerprint, scan, screenStep, merge, finalize, dataTables, countRows,
    tools: { refreshRoots, all, up, within, shadowOf, textOf, visible, classesOf, overlap, shape, imageUrl, guessName, findLists, clean },
  };
})();
