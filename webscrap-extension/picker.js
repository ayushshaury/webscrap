// Lets the user click data on the page. Added to every frame, after engine.js.
(() => {
  if (globalThis.__webscrapPicker) return;
  const { all, up, refreshRoots, shadowOf, textOf, imageUrl, classesOf, overlap, shape, guessName, findLists } = globalThis.__webscrap.tools;

  // ---------- drawn above the page, so the page itself is never changed
  const NIGHT = "#0d1136", BLUE = "#2036f5", FONT = "WebScrapLetters,'Segoe UI Variable Display',system-ui,sans-serif", PLAIN = "'Segoe UI Variable Text',system-ui,sans-serif";
  const STUCK = "border:3px solid #fff;box-shadow:0 1px 3px rgba(13,17,54,.35),0 8px 22px rgba(13,17,54,.22)";
  const KEYS = [["Click", "to snip", "#ff9edb"], ["Shift", "for less", "#cdfb3e"], ["↑", "for more", "#ffe14d"], ["Esc", "when done", "#8fd3ff"]];
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  let layer = null, marked = null, hovered = null, bar = null, tag = null, snips = [], face = null;
  function clearOutlines() { layer?.remove(); layer = null; }
  const make = (style, ...inside) => {
    const node = document.createElement("div");
    node.style.cssText = style;
    node.append(...inside);
    return node;
  };
  const drawing = (name, attributes, ...inside) => {
    const node = document.createElementNS("http://www.w3.org/2000/svg", name);
    Object.entries(attributes).forEach(([key, value]) => node.setAttribute(key, value));
    node.append(...inside);
    return node;
  };
  function logo() {
    const mark = drawing("svg", { viewBox: "-8 -8 144 144", width: 42, height: 42, fill: "none", stroke: BLUE, "stroke-width": 12, "stroke-linecap": "round", "stroke-linejoin": "round" },
      drawing("path", { d: "M8 56.8C5.7 33.7 20.7 14.9 43.7 12L74.3 8.2C98.5 5.2 117.5 20.6 119.6 44.8L121.2 64.2C123.4 89.6 106.8 111 81.6 115.1L54.5 119.5C31.6 123.3 13.3 109.3 11 86.2Z", fill: "#ff9edb", stroke: "#fff", "stroke-width": 15, "paint-order": "stroke" }),
      drawing("path", { d: "M42 43v14", "stroke-width": 17 }), drawing("path", { d: "M77 50c5-9 16-11 23-4M41 81v2c0 12 5 19 14 19s14-7 14-18v-4 4c0 10 6 16 15 15s13-8 12-19v-2" }));
    mark.style.cssText = "display:block;flex:none;margin:-14px 0 -8px;transform:rotate(-8deg)";
    return mark;
  }
  // Two halves that can snip. Each is a handle and a blade.
  function scissors() {
    const half = (flip) => {
      const turn = drawing("g", {}, drawing("path", { d: "M50 50l39 23.500", stroke: "#fff", "stroke-width": 11 }), drawing("path", { d: "M34.500 38L52 51", stroke: BLUE, "stroke-width": 10 }), drawing("circle", { cx: 24, cy: 31, r: 12.5, stroke: BLUE, "stroke-width": 10 }));
      turn.style.transformOrigin = "52px 50px";
      snips.push(turn);
      return drawing("g", flip ? { transform: "matrix(1 0 0 -1 0 100)" } : {}, turn);
    };
    snips = [];
    const svg = drawing("svg", { viewBox: "0 0 100 100", width: 26, height: 26, fill: "none", "stroke-linecap": "round" }, half(false), half(true));
    svg.style.cssText = "display:block;flex:none";
    return svg;
  }
  function openLayer() {
    if (layer?.isConnected) return;
    layer = document.createElement("div");
    layer.style.cssText = "all:initial;display:contents";
    // Colours go on like a highlighter, so the page stays readable. Lines and labels go on top.
    const sheet = (more) => make(`position:fixed;inset:0;z-index:2147483647;pointer-events:none;${more}`);
    const colours = sheet("mix-blend-mode:multiply"), lines = sheet("");
    [marked, hovered] = [0, 1].map(() => ({ colours: make(""), lines: make("") }));
    bar = make(`display:none;position:fixed;left:50%;bottom:20px;transform:translateX(-50%);flex-wrap:wrap;align-items:center;justify-content:center;gap:9px 15px;box-sizing:border-box;width:max-content;max-width:94vw;padding:13px 20px 14px 14px;border-radius:26px 22px 28px 23px;background:${NIGHT};color:#fff;font:900 17px/1.2 ${FONT};${STUCK}`);
    tag = make(`display:none;position:fixed;left:0;top:0;align-items:center;gap:7px;max-width:260px;padding:5px 13px 6px 8px;border-radius:6px 17px 18px 16px;color:${NIGHT};font:900 17px/1.2 ${FONT};white-space:nowrap;${STUCK}`);
    colours.append(marked.colours, hovered.colours);
    lines.append(marked.lines, hovered.lines, bar, tag);
    layer.attachShadow({ mode: "closed" }).append(colours, lines);
    document.documentElement.append(layer);
  }
  // The place for a name: right after the words, or in the corner of a photo.
  function beside(el, r, photo) {
    const words = document.createRange();
    words.selectNodeContents(el);
    const end = words.getBoundingClientRect().right || r.right;
    const left = photo ? r.left + 9 : end + 7, top = photo ? r.top + 9 : r.top + Math.min(r.height / 2, 26) - 13;
    return `position:fixed;left:${Math.max(4, Math.min(left, innerWidth - 90))}px;top:${Math.max(4, top)}px;`;
  }
  // Something that will be cut has a dashed line around it. Something that has been cut is coloured in, with its name beside the first one.
  function around(elements, color, cut, name = "") {
    const colours = [], lines = [];
    const photo = elements.length > 0 && (elements[0].matches("img, picture, video") || !textOf(elements[0]));
    for (const el of elements.slice(0, 500)) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      const place = `position:fixed;box-sizing:border-box;left:${r.left - 5}px;top:${r.top - 3}px;width:${r.width + 10}px;height:${r.height + 6}px;border-radius:9px 11px 8px 10px;`;
      if (!photo) colours.push(make(`${place}background:${color}${cut ? "" : "99"}`));
      lines.push(make(place + (!cut ? `border:2.5px dashed ${BLUE};box-shadow:0 0 0 2px #fff` : photo ? `border:5px solid ${color};box-shadow:0 0 0 2px #fff,inset 0 0 0 2px #fff` : `border:1.5px solid ${color}`)));
      if (name && lines.length === 1) lines.push(make(`${beside(el, r, photo)}max-width:180px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;padding:1px 9px 2px;border-radius:9px 11px 8px 10px;background:${color};color:${NIGHT};font:700 13px/1.3 ${PLAIN};transform:rotate(-3deg);border:3px solid #fff;box-shadow:0 1px 3px rgba(13,17,54,.4)`, name));
    }
    return { colours, lines };
  }
  function show(place, ...groups) {
    place.colours.replaceChildren(...groups.flatMap((g) => g.colours));
    place.lines.replaceChildren(...groups.flatMap((g) => g.lines));
  }
  function say(message, keys = []) {
    bar.style.display = message ? "flex" : "none";
    bar.replaceChildren(make("display:flex;align-items:center;gap:12px", logo(), message),
      ...keys.map(([key, use, color]) => make("display:flex;align-items:center;gap:7px;white-space:nowrap;font-size:15px", make(`padding:2px 9px 4px;border-radius:9px 11px 8px 10px;background:${color};color:${NIGHT};box-shadow:0 3px 0 rgba(255,255,255,.28)`, key), use)));
  }
  // The scissors and what they are about to cut, next to the mouse.
  function follow(x, y, color, ...words) {
    if (words.length) {
      tag.style.display = "flex";
      tag.style.background = color;
      tag.replaceChildren(scissors(), ...words);
    }
    const { offsetWidth: w, offsetHeight: h } = tag;
    tag.style.transform = `translate(${Math.min(x + 15, innerWidth - w - 6)}px,${y + 20 + h > innerHeight ? y - h - 12 : y + 20}px) rotate(-2deg)`;
  }
  function snip(x, y, color) {
    if (calm()) return;
    snips.forEach((half) => half.animate([{ transform: "rotate(0)" }, { transform: "rotate(-26deg)" }, { transform: "rotate(0)" }], { duration: 230 }));
    for (let i = 0; i < 12; i++) {
      const bit = make(`position:fixed;left:${x}px;top:${y}px;width:9px;height:12px;border-radius:${["2px", "50%", "2px 9px"][i % 3]};background:${i % 4 ? color : BLUE}`);
      const angle = (i / 12) * Math.PI * 2, far = 34 + Math.random() * 46;
      tag.after(bit);
      bit.animate([{ transform: "scale(.4)" }, { transform: `translate(${Math.cos(angle) * far}px,${Math.sin(angle) * far - 18}px) rotate(${angle * 200}deg)`, offset: 0.5 }, { transform: `translate(${Math.cos(angle) * far * 1.2}px,${Math.sin(angle) * far + 46}px) rotate(${angle * 340}deg)`, opacity: 0 }],
        { duration: 620 + Math.random() * 260, easing: "cubic-bezier(.15,.7,.5,1)" }).onfinish = () => bit.remove();
    }
  }
  // Our letters, sent by the panel. Pages can block font files, but not a font that is already here.
  function lend(letters) {
    if (face || !letters) return;
    try {
      face = new FontFace("WebScrapLetters", Uint8Array.from(atob(letters), (c) => c.charCodeAt(0)).buffer, { weight: "900" });
      document.fonts.add(face);
      face.load().catch(() => {});
    } catch { face = null; }
  }
  function takeBack() { if (face) document.fonts.delete(face); face = null; }

  // ---------- selectors
  const dotted = (names) => names.map((c) => `.${CSS.escape(c)}`).join("");
  // Neighbours that look like the same kind of thing.
  function alike(el) {
    const mine = classesOf(el);
    return [...(el.parentNode?.children || [])].filter((s) => s.localName === el.localName && (mine.length
      ? mine.some((c) => s.classList.contains(c))
      : !classesOf(s).length && (/^(li|tr|article|dd|dt)$/.test(el.localName) || (s.children.length > 0 && overlap(shape(s), shape(el)) > 0.5))));
  }
  function describe(el, group = [el]) {
    return el.localName + dotted(classesOf(el).filter((c) => group.filter((s) => s.classList.contains(c)).length >= group.length * 0.6).slice(0, 2));
  }
  function boxAround(el) {
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (!/^(td|th|thead|tbody)$/.test(e.localName) && alike(e).length > 1) return e;
    }
    return null;
  }
  function position(el) {
    if (/^(td|th)$/.test(el.localName)) return `:nth-child(${[...el.parentElement.children].indexOf(el) + 1})`;
    const same = [...(el.parentElement?.children || [])].filter((s) => s.localName === el.localName);
    return same.length > 1 ? `:nth-of-type(${same.indexOf(el) + 1})` : "";
  }
  function onlyThis(el) {
    const parts = [];
    for (let e = el; e && e !== document.body; e = e.parentElement) {
      if (e.id && !/\d{3,}/.test(e.id)) { parts.unshift(`#${CSS.escape(e.id)}`); break; }
      parts.unshift(e.localName + position(e));
    }
    return parts.join(" > ");
  }
  // A selector for this element and the matching one in every other item. narrow: keep its exact position.
  function selectorFor(el, narrow) {
    const box = boxAround(narrow ? el.parentElement : el);
    if (!box) return onlyThis(el);
    const root = el.getRootNode();
    const holder = box.parentElement && box.parentElement !== document.body ? `${describe(box.parentElement)} > ` : "";
    const outer = holder + describe(box, alike(box));
    if (box === el) {
      // Links side by side can look the same but mean different things, such as ".../stars" and ".../forks".
      const end = el.localName === "a" && !narrow && el.getAttribute("href")?.match(/\/[a-z]{3,20}$/i)?.[0];
      const same = end ? root.querySelectorAll(`${outer}[href$="${end}"]`).length : 0;
      return same >= 3 && same < root.querySelectorAll(outer).length ? `${outer}[href$="${end}"]` : outer;
    }
    const path = [];
    for (let e = el; e !== box; e = e.parentElement) path.unshift(e.localName + (narrow || /^(td|th)$/.test(e.localName) || !classesOf(e).length ? position(e) : ""));
    const options = [`${outer} > ${path.join(" > ")}`];
    if (!narrow && classesOf(el).length) options.push(`${outer} ${el.localName}${dotted(classesOf(el).slice(0, 2))}`, `${outer} ${el.localName}${dotted(classesOf(el).slice(0, 1))}`);
    // Best is the one found in the most items, with the fewest extra matches.
    const boxes = [...root.querySelectorAll(outer)];
    const rate = (selector) => {
      const hits = [...root.querySelectorAll(selector)];
      return hits.includes(el) ? boxes.filter((b) => hits.some((h) => b.contains(h))).length * 2 - hits.length : -Infinity;
    };
    const best = options.map((s) => ({ s, score: rate(s) })).sort((a, b) => b.score - a.score)[0];
    // A link without a class is better known by where it goes, such as "user?id=", than by its place in the line.
    const goes = !narrow && el.localName === "a" && !classesOf(el).length && el.getAttribute("href")?.match(/^(?!https?:|#)[\w./-]*?[a-z]{3,}(\?\w+=|\/(?=.))/i)?.[0];
    if (goes) {
      const byLink = `${outer} a[href^="${CSS.escape(goes)}"]`;
      const count = (selector) => root.querySelectorAll(selector).length;
      if (rate(byLink) >= best.score - boxes.length * 0.2 && count(byLink) <= count(best.s)) return byLink;
    }
    return best.s;
  }

  // ---------- names
  // The heading above a table cell.
  function columnHead(el) {
    const cell = el.closest("td");
    const table = cell?.closest("table");
    const head = table && [...table.rows].find((r) => r.cells.length > 1 && [...r.cells].every((c) => c.localName === "th"));
    if (!head || head.contains(cell)) return "";
    const start = (c) => [...c.parentElement.cells].slice(0, c.cellIndex).reduce((n, s) => n + s.colSpan, 0);
    return textOf([...head.cells].find((h) => start(h) <= start(cell) && start(h) + h.colSpan > start(cell)) || head).slice(0, 40);
  }
  const isPerson = (el) => /(^|[/?&])(user|author|profile|member|people)s?[/=?]|\/@\w/i.test(el.closest("a")?.getAttribute("href") || "");
  // The end of the links, when that is what sets these apart from the links beside them.
  function linkName() {
    const word = selector.match(/\[href\$="\/(\w+)"\]$/)?.[1] || "";
    return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
  }
  // A class name that is a normal word, such as "wins".
  function plainName(el) {
    const word = classesOf(el).find((c) => /^[a-z]{4,14}$/i.test(c) && !/^(text|item|link|content|wrapper|container|inner|label|value|title|bold|small|large|left|right|center|block|flex|grid|col|row)$/i.test(c));
    return word ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : "";
  }

  // ---------- picking
  let picking = false, target = null, narrow = false, lifted = 0, selector = "", matches = [];
  let picks = [], next = "#ff9edb", mouse = [0, 0], searched = 0; // picks: the columns so far, each with its colour and what it matches
  function under(x, y) {
    let stack = document.elementsFromPoint(x, y);
    // Cards are often covered by an empty link. Look through it to the text or image below.
    let el = stack.find((e) => e.matches("img") || [...e.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim())) || stack[0];
    if (shadowOf(stack[0])) el = stack[0];
    for (let shadow = el && shadowOf(el); shadow;) {
      const inner = shadow.elementFromPoint(x, y);
      if (!inner || inner === el) break;
      el = inner;
      shadow = shadowOf(el);
    }
    while (el && !(el instanceof HTMLElement)) el = up(el);
    return el;
  }
  // One word of a link or heading, such as a highlighted search term, stands for the whole title.
  function whole(el) {
    const title = el?.parentElement?.closest("a,h1,h2,h3,h4,h5,h6");
    if (!title || !/^(b|strong|i|em|mark|span|u|font|small)$/.test(el.localName)) return el;
    const mixed = [...title.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.data.trim());
    return mixed && textOf(title).length < 300 && !guessName([textOf(el)], { names: [el.getAttribute("class") || ""] }) ? title : el;
  }
  function drawPicks() {
    openLayer();
    show(marked, ...picks.map((p) => around(p.found, p.color, true, p.name)));
  }
  function findPicks() {
    searched = Date.now();
    for (const p of picks) p.found = all(p.selector);
  }
  function nothingHere() {
    openLayer();
    show(hovered);
    tag.style.display = "none";
  }
  function draw() {
    let el = narrow ? target : whole(target);
    for (let i = 0; i < lifted && up(el) && up(el) !== document.body; i++) el = up(el);
    if (!el || el === document.documentElement || el === document.body) { nothingHere(); return; }
    selector = selectorFor(el, narrow);
    refreshRoots();
    matches = all(selector);
    drawPicks();
    show(hovered, around(matches, next, false));
    follow(...mouse, next, `×${matches.length}`);
    return el;
  }
  const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  function onMove(e) {
    mouse = [e.clientX, e.clientY];
    const el = under(...mouse);
    if (el === target && e.shiftKey === narrow) { if (layer) follow(...mouse); return; }
    if (el !== target) lifted = 0;
    target = el;
    narrow = e.shiftKey;
    draw();
  }
  // The mouse left the page, or went into a frame, which draws its own outlines.
  function onLeave(e) {
    if (e.relatedTarget && !e.relatedTarget.matches?.("iframe, frame")) return;
    target = null;
    nothingHere();
  }
  function onClick(e) {
    block(e);
    mouse = [e.clientX, e.clientY];
    target = under(...mouse) || target;
    narrow = e.shiftKey;
    const el = draw();
    if (!el) return;
    const image = el.matches("img") || (!textOf(el) && el.querySelector("img"));
    const value = image ? "" : textOf(el);
    const names = [el, up(el)].map((n) => n && ["itemprop", "data-testid", "class", "id"].map((a) => n.getAttribute(a) || "").join(" "));
    const field = {
      selector, mode: image ? "image" : "text",
      name: image ? "Image" : columnHead(el) || guessName([value], { names, heading: !!el.closest("h1,h2,h3,h4,h5,h6") }) || linkName() || (isPerson(el) ? "Author" : "") || plainName(el) || (el.closest("a") ? "Title" : ""),
    };
    const taken = picks.find((p) => p.selector === selector);
    follow(...mouse, taken?.color || next, make(`font:700 14px/1.3 ${PLAIN};overflow:hidden;text-overflow:ellipsis`, field.name || "Column"), taken ? "is already yours" : `×${matches.length} snipped!`);
    snip(...mouse, taken?.color || next);
    chrome.runtime.sendMessage({ type: "picked", field }).catch(() => {});
  }
  function onKey(e) {
    if (e.key === "Escape") { block(e); chrome.runtime.sendMessage({ type: "pick-end" }).catch(() => {}); stop(); return; }
    if (e.key === "ArrowUp") { block(e); lifted++; draw(); }
    if (e.key === "ArrowDown") { block(e); lifted = Math.max(0, lifted - 1); draw(); }
    if (e.key === "Shift" && !narrow) { narrow = true; draw(); }
  }
  function onKeyUp(e) { if (e.key === "Shift") { narrow = false; draw(); } }

  const events = [["mousemove", onMove], ["mouseout", onLeave], ["click", onClick], ["keydown", onKey], ["keyup", onKeyUp],
    ...["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "touchstart", "touchend"].map((n) => [n, block])];
  // Lists can grow while scrolling, so look for new matches now and then.
  const onScroll = () => {
    if (Date.now() - searched > 500) findPicks();
    if (target) draw(); else drawPicks();
  };
  // The columns that were picked so far, and the colour for the next one.
  function marks(list, color) {
    refreshRoots();
    picks = list;
    next = color;
    findPicks();
    drawPicks();
    show(hovered);
  }
  function start(list, color, letters) {
    if (picking) return;
    picking = true;
    target = null;
    lend(letters);
    marks(list, color);
    events.forEach(([name, fn]) => addEventListener(name, fn, { capture: true, passive: false }));
    addEventListener("scroll", onScroll, { capture: true, passive: true });
    if (window === window.top) say("Click what you want", KEYS);
  }
  function stop() {
    if (picking) {
      events.forEach(([name, fn]) => removeEventListener(name, fn, { capture: true }));
      removeEventListener("scroll", onScroll, { capture: true });
    }
    picking = false;
    clearOutlines();
    takeBack();
  }
  function showList(key, letters) {
    refreshRoots();
    const list = findLists().find((l) => l.key === key);
    if (!list) return false;
    const elements = list.items.flat();
    elements[0].scrollIntoView({ block: "center", behavior: "instant" });
    lend(letters);
    openLayer();
    show(hovered, around(elements, "#ff9edb", false));
    say(`${list.items.length} items, right here`);
    setTimeout(() => { if (!picking) { clearOutlines(); takeBack(); } }, 2500);
    return true;
  }
  globalThis.__webscrapPicker = { start, stop, marks, showList };
})();
