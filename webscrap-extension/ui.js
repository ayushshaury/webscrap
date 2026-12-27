// Shared by the side panel and the data page: colours, icons, stickers, the character, menus and the list of file types.
const UI = (() => {
  const FORMATS = {
    csv: ["CSV", "Opens in Excel and Google Sheets"], xlsx: ["Excel", "One sheet for each kind of data"],
    pdf: ["PDF", "A scrapbook, photos and all"], images: ["Images", "The real pictures, in a ZIP"],
    md: ["Markdown", "For notes and AI chats"], json: ["JSON", "For the coders"], txt: ["Text", "Just words, no layout"], html: ["HTML", "The scrapbook as a web page"],
  };
  // A column keeps its colour everywhere: on the website, in the panel and on the data page.
  const COLORS = ["#ff9edb", "#cdfb3e", "#ffe14d", "#8fd3ff", "#c3adff", "#ff8f4a"];
  const color = (i) => COLORS[i % COLORS.length];

  // el("p", { className: "hint" }, "text", child). Text is never read as HTML.
  function el(tag, props = {}, ...children) {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children.filter((c) => c != null));
    return node;
  }
  function svg(tag, attributes, ...children) {
    const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
    Object.entries(attributes).forEach(([name, value]) => node.setAttribute(name, value));
    node.append(...children);
    return node;
  }
  const use = (name, attributes = {}) => svg("use", { href: `brand.svg#${name}`, ...attributes });
  const icon = (name) => svg("svg", { class: "icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, use(name));
  const sticker = (name) => svg("svg", { class: `sticker ${name}`, "aria-hidden": "true" }, use(`s-${name}`));

  const still = () => document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches;
  // Counts up or down to the number. null empties the place.
  function roll(place, to) {
    const from = place.shown || 0;
    place.shown = to;
    if (to === null) return place.replaceChildren();
    const write = (n) => { place.textContent = Math.round(n).toLocaleString(); };
    place.style.setProperty("--n", Math.max(from, to).toLocaleString().length);
    if (to === from || still()) return write(to);
    const began = performance.now();
    const step = (now) => {
      if (place.shown !== to) return;
      const part = Math.min(1, Math.max(0, (now - began) / 480));
      write(from + (to - from) * (1 - (1 - part) ** 3));
      if (part < 1) requestAnimationFrame(step);
    };
    write(from || to);
    requestAnimationFrame(step);
  }

  // The nearest element with data-mood decides how it looks: idle, look, work, happy, wink, sad or sleep.
  const face = () => svg("svg", { class: "face", viewBox: "18 24 100 92", "aria-hidden": "true" },
    svg("ellipse", { class: "cheek", cx: 30, cy: 73, rx: 9, ry: 5.5 }), svg("ellipse", { class: "cheek", cx: 108, cy: 72, rx: 9, ry: 5.5 }),
    svg("g", { class: "look" },
      svg("g", { transform: "translate(43 50)" }, svg("path", { class: "eye" })),
      svg("g", { transform: "translate(89 49)" }, svg("path", { class: "eye second" })),
      svg("path", { class: "mouth", d: "M41 81v2c0 12 5 19 14 19s14-7 14-18v-4 4c0 10 6 16 15 15s13-8 12-19v-2" })),
    svg("g", { transform: "translate(33 70)" }, svg("path", { class: "tear" })),
    svg("g", { class: "zzz" }, ...[[92, 34, 1], [105, 20, .8], [115, 8, .62]].map(([x, y, size]) => {
      const z = svg("text", { x: x / size, y: y / size, transform: `scale(${size})` });
      z.textContent = "z";
      return z;
    })));
  const legs = () => [0, 1].map(() => svg("svg", { class: "leg", "aria-hidden": "true" }, use("leg")));
  // Two halves that open and close.
  const scissors = () => svg("svg", { class: "sticker snip", viewBox: "-8 -8 116 116", "aria-hidden": "true" },
    ...["edge", "blade"].flatMap((part) => [use(part, { class: "half" }), svg("g", { transform: "matrix(1 0 0 -1 0 100)" }, use(part, { class: "half" }))]));

  // Throws paper scraps in the air.
  function party(place) {
    if (still()) return;
    const { left, top, width, height } = place.getBoundingClientRect();
    for (let i = 0; i < 46; i++) {
      const bit = el("i", { className: "bit", ariaHidden: "true" });
      Object.assign(bit.style, { left: `${left + width * (0.15 + Math.random() * 0.7)}px`, top: `${top + height * 0.4}px`, background: color(i), borderRadius: ["2px", "50%", "2px 10px"][i % 3] });
      document.body.append(bit);
      const x = (Math.random() - 0.5) * width * 1.1, up = height * (0.5 + Math.random() * 1.1), turn = (Math.random() - 0.5) * 900;
      bit.animate([
        { transform: "scale(.3)" },
        { transform: `translate(${x * 0.75}px, ${-up}px) rotate(${turn * 0.5}deg)`, offset: 0.32, easing: "cubic-bezier(.45, 0, .85, .6)" },
        { transform: `translate(${x}px, ${260 + Math.random() * 260}px) rotate(${turn}deg)`, opacity: 0 },
      ], { duration: 1500 + Math.random() * 900, easing: "cubic-bezier(.1, .75, .35, 1)" }).onfinish = () => bit.remove();
    }
  }

  const isUrl = (v) => /^https?:\/\/\S+$/.test(v);
  const short = (url) => { try { const u = new URL(url); return decodeURI(u.host.replace(/^www\./, "") + u.pathname.replace(/\/$/, "") + u.search); } catch { return url; } };
  // What a column holds decides how it is shown: "image", "link", "number" or "text".
  function kindOf(s, c) {
    if (s.kinds?.[c]) return s.kinds[c];
    if (s.id === "images" && c === 1) return "image";
    const some = s.rows.map((r) => r[c]).filter(Boolean).slice(0, 200);
    if (!some.length) return "text";
    if (some.every(isUrl)) return /\b(image|photo|picture|thumb|logo|cover)/i.test(s.columns[c]) || some.filter((v) => /\.(png|jpe?g|gif|webp|avif|svg)([?#]|$)/i.test(v)).length > some.length / 2 ? "image" : "link";
    // Numbers may have a currency or a unit, but the same one throughout. "3 hours ago" and "2 days ago" are not numbers,
    // and neither is anything that starts with a word, like "Photo 1".
    const units = new Set(some.map((v) => v.replace(/[\d.,\s\u00a0-]+/g, "")));
    return units.size <= 2 && some.every((v) => v.length < 40 && /^[^\d\n]{0,6}\d[\d.,\s\u00a0]*[^\d\n]{0,14}$/.test(v) && !/^\D*\p{Ll}{2}/u.test(v)) ? "number" : "text";
  }

  // A word on a piece of coloured paper.
  function tag(text, i) {
    const node = el("b", { className: "tag" }, text);
    node.style.setProperty("--c", color(i));
    return node;
  }
  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;
  const size = (bytes) => (bytes < 1e5 ? `${Math.ceil(bytes / 1e3)} KB` : `${(bytes / 1e6).toLocaleString(undefined, { maximumFractionDigits: bytes < 1e7 ? 1 : 0 })} MB`);

  // Menus close after a click elsewhere, or with Esc.
  addEventListener("click", (e) => document.querySelectorAll(".menu[open]").forEach((m) => { if (!m.contains(e.target)) m.open = false; }));
  addEventListener("keydown", (e) => {
    const menu = e.key === "Escape" && document.querySelector(".menu[open]");
    if (!menu) return;
    e.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus();
  });

  // The menu for light and dark.
  document.querySelectorAll("[data-themes]").forEach((menu) => {
    const themes = { auto: ["Auto", "Same as your browser"], light: ["Light", "Fresh paper"], dark: ["Dark", "For the night owls"] };
    const draw = () => {
      menu.querySelector("summary").replaceChildren(icon(Theme.choice()));
      menu.querySelector(`input[value=${Theme.choice()}]`).checked = true;
    };
    menu.lastElementChild.append(...Object.entries(themes).map(([value, [name, about]], i) =>
      el("label", { className: "option" }, el("input", { type: "radio", name: "theme", value }), tag(name, i + 2), el("small", {}, about), icon("check"))));
    menu.onchange = (e) => Theme.set(e.target.value);
    menu.lastElementChild.onclick = (e) => { if (e.target.matches("input") && e.detail) menu.open = false; };
    addEventListener("theme", draw);
    draw();
  });

  document.querySelectorAll("[data-icon]").forEach((node) => node.prepend(icon(node.dataset.icon)));
  document.querySelectorAll("[data-sticker]").forEach((node) => node.prepend(sticker(node.dataset.sticker)));
  document.querySelectorAll("[data-face]").forEach((node) => node.append(face()));
  document.querySelectorAll("[data-legs]").forEach((node) => node.append(...legs()));
  return { FORMATS, color, el, svg, icon, sticker, scissors, tag, roll, party, plural, size, isUrl, short, kindOf };
})();
