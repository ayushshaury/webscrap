// Lets the user click data on the page. Added to every frame, after engine.js.
(() => {
  if (globalThis.__webscrapPicker) return;
  const { all, up, refreshRoots, shadowOf, textOf, imageUrl, classesOf, overlap, shape, guessName, findLists } = globalThis.__webscrap.tools;

  // ---------- outlines, drawn above the page so the page itself is never changed
  let layer = null;
  function clearOutlines() { layer?.remove(); layer = null; }
  const make = (style, ...inside) => {
    const node = document.createElement("div");
    node.style.cssText = style;
    node.append(...inside);
    return node;
  };
  const KEYS = [["Click", "to pick"], ["Shift", "for less"], ["↑", "for more"], ["Esc", "when done"]];
  function logo() {
    const shape = (tag, attributes) => {
      const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
      Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
      return node;
    };
    const mark = shape("svg", { viewBox: "0 0 128 128", width: 30, height: 30, fill: "none", stroke: "#2036f5", "stroke-width": 12, "stroke-linecap": "round", "stroke-linejoin": "round" });
    mark.append(shape("path", { d: "M8 56.8C5.7 33.7 20.7 14.9 43.7 12L74.3 8.2C98.5 5.2 117.5 20.6 119.6 44.8L121.2 64.2C123.4 89.6 106.8 111 81.6 115.1L54.5 119.5C31.6 123.3 13.3 109.3 11 86.2Z", fill: "#ff9edb", stroke: "none" }), shape("path", { d: "M42 43v14", "stroke-width": 17 }),
      shape("path", { d: "M77 50c5-9 16-11 23-4M41 81v2c0 12 5 19 14 19s14-7 14-18v-4 4c0 10 6 16 15 15s13-8 12-19v-2" }));
    return mark;
  }
  function outline(elements, message, keys = []) {
    clearOutlines();
    layer = document.createElement("div");
    layer.style.cssText = "all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none";
    const inside = layer.attachShadow({ mode: "closed" });
    for (const el of elements.slice(0, 500)) {
      const r = el.getBoundingClientRect();
      if (!r.width || r.bottom < 0 || r.top > innerHeight) continue;
      inside.append(make(`position:fixed;left:${r.left - 4}px;top:${r.top - 4}px;width:${r.width + 4}px;height:${r.height + 4}px;border:2px solid #2036f5;border-radius:7px;background:rgba(255,158,219,.36)`));
    }
    if (message) {
      const hints = keys.map(([key, use]) => make("display:flex;align-items:center;gap:6px;font-weight:400;white-space:nowrap", make("background:#ff9edb;color:#0d1136;font-weight:600;line-height:22px;padding:0 8px;border-radius:7px", key), use));
      inside.append(make("position:fixed;left:50%;bottom:22px;transform:translateX(-50%);display:flex;flex-wrap:wrap;align-items:center;gap:8px 16px;box-sizing:border-box;width:max-content;max-width:94vw;padding:10px 18px 10px 12px;border-radius:20px;background:#0d1136;color:#eef0ff;font:600 14px/1.4 'Segoe UI Variable Text',system-ui,sans-serif;box-shadow:0 14px 40px rgba(13,17,54,.4)",
        make("display:flex;align-items:center;gap:11px", logo(), message), ...hints));
    }
    document.documentElement.append(layer);
  }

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
  function draw() {
    let el = narrow ? target : whole(target);
    for (let i = 0; i < lifted && up(el) && up(el) !== document.body; i++) el = up(el);
    if (!el || el === document.documentElement || el === document.body) return;
    selector = selectorFor(el, narrow);
    refreshRoots();
    matches = all(selector);
    outline(matches, `${matches.length} matching`, KEYS);
    return el;
  }
  const block = (e) => { e.preventDefault(); e.stopImmediatePropagation(); };
  function onMove(e) {
    const el = under(e.clientX, e.clientY);
    if (el === target && e.shiftKey === narrow) return;
    if (el !== target) lifted = 0;
    target = el;
    narrow = e.shiftKey;
    draw();
  }
  function onClick(e) {
    block(e);
    target = under(e.clientX, e.clientY) || target;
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
    outline(matches, `${field.name || "Column"} added, ${matches.length} ${matches.length === 1 ? "match" : "matches"}. Pick something else, or finish.`, KEYS.slice(3));
    chrome.runtime.sendMessage({ type: "picked", field }).catch(() => {});
  }
  function onKey(e) {
    if (e.key === "Escape") { block(e); chrome.runtime.sendMessage({ type: "pick-end" }).catch(() => {}); stop(); return; }
    if (e.key === "ArrowUp") { block(e); lifted++; draw(); }
    if (e.key === "ArrowDown") { block(e); lifted = Math.max(0, lifted - 1); draw(); }
    if (e.key === "Shift" && !narrow) { narrow = true; draw(); }
  }
  function onKeyUp(e) { if (e.key === "Shift") { narrow = false; draw(); } }

  const events = [["mousemove", onMove], ["click", onClick], ["keydown", onKey], ["keyup", onKeyUp],
    ...["mousedown", "mouseup", "pointerdown", "pointerup", "auxclick", "dblclick", "touchstart", "touchend"].map((n) => [n, block])];
  const onScroll = () => { if (target) draw(); };
  function start() {
    if (picking) return;
    picking = true;
    target = null;
    events.forEach(([name, fn]) => addEventListener(name, fn, { capture: true, passive: false }));
    addEventListener("scroll", onScroll, { capture: true, passive: true });
    if (window === window.top) outline([], "Click the data you want", KEYS.slice(3));
  }
  function stop() {
    if (picking) {
      events.forEach(([name, fn]) => removeEventListener(name, fn, { capture: true }));
      removeEventListener("scroll", onScroll, { capture: true });
    }
    picking = false;
    clearOutlines();
  }
  function showList(key) {
    refreshRoots();
    const list = findLists().find((l) => l.key === key);
    if (!list) return false;
    const elements = list.items.flat();
    elements[0].scrollIntoView({ block: "center", behavior: "instant" });
    outline(elements, `${list.items.length} items found here`);
    setTimeout(clearOutlines, 2500);
    return true;
  }
  globalThis.__webscrapPicker = { start, stop, showList };
})();
