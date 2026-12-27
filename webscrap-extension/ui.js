// Shared by the side panel and the data page: icons, the big numbers, the face, menus and the list of file types.
const UI = (() => {
  const FORMATS = {
    csv: ["CSV", "Opens in Excel and Google Sheets"], xlsx: ["Excel", "One sheet for each kind of data"],
    pdf: ["PDF", "For printing and sharing"], md: ["Markdown", "For notes and AI chats"],
    json: ["JSON", "For code"], txt: ["Text", "Plain words, no layout"], html: ["HTML", "A page for any browser"],
  };
  // Drawn with the same line as the name: [width, path].
  const DIGITS = {
    0: [28, "M0 20a14 14 0 0 1 28 0v20a14 14 0 0 1-28 0z"], 1: [13, "M0 15 13 6v48"], 2: [28, "M1 19a13.200 13.200 0 1 1 23.300 8.600L1 54h27"],
    3: [27, "M3 12.500A11.800 11.800 0 1 1 13 29a12.500 12.500 0 1 1-12 16"], 4: [29, "M21 54V6L0 41h29"], 5: [27, "M25 6H5L3.500 30A13.500 13.500 0 1 1 1 46"],
    6: [28, "M20 6C8 12 0 24 0 40a14 14 0 1 0 14-14A14 14 0 0 0 0 40"], 7: [27, "M0 6h27L10 54"],
    8: [27, "M13.500 6a11.500 11.500 0 1 0 0 23 11.500 11.500 0 1 0 0-23M13.500 29a12.500 12.500 0 1 0 0 25 12.500 12.500 0 1 0 0-25"],
    9: [28, "M8 54c12-6 20-18 20-34A14 14 0 1 0 14 34a14 14 0 0 0 14-14"], ",": [4, "M4 53l-4 9"],
  };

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
  const icon = (name) => svg("svg", { class: "icon", viewBox: "0 0 20 20", "aria-hidden": "true" }, svg("use", { href: `brand.svg#${name}` }));

  function number(value) {
    let text = value.toLocaleString();
    if (![...text].every((c) => DIGITS[c])) text = value.toLocaleString("en");
    let x = 7;
    const shapes = [...text].map((c) => {
      const shape = svg("path", { transform: `translate(${x})`, d: DIGITS[c][1] });
      x += DIGITS[c][0] + 18;
      return shape;
    });
    return svg("svg", { viewBox: `0 -1 ${x - 11} 66`, role: "img", "aria-label": text, fill: "none", stroke: "currentColor", "stroke-width": 12, "stroke-linecap": "round", "stroke-linejoin": "round" }, ...shapes);
  }
  // Counts up or down to the number. null empties the place.
  function roll(place, to) {
    const from = place.shown || 0;
    place.shown = to;
    if (to === null) return place.replaceChildren();
    if (to === from || document.hidden || matchMedia("(prefers-reduced-motion: reduce)").matches) return place.replaceChildren(number(to));
    const began = performance.now();
    const step = (now) => {
      if (place.shown !== to) return;
      const part = Math.min(1, Math.max(0, (now - began) / 420));
      place.replaceChildren(number(Math.round(from + (to - from) * (1 - (1 - part) ** 3))));
      if (part < 1) requestAnimationFrame(step);
    };
    place.replaceChildren(number(from || to));
    requestAnimationFrame(step);
  }

  // The nearest element with data-mood decides how it looks: idle, look, work, happy, wink, sad or sleep.
  const face = () => svg("svg", { class: "face", viewBox: "24 30 92 80", "aria-hidden": "true" }, svg("g", { class: "look" },
    svg("g", { transform: "translate(43 50)" }, svg("path", { class: "eye" })),
    svg("g", { transform: "translate(89 49)" }, svg("path", { class: "eye second" })),
    svg("path", { class: "mouth", d: "M41 81v2c0 12 5 19 14 19s14-7 14-18v-4 4c0 10 6 16 15 15s13-8 12-19v-2" })));

  const plural = (n, one, many) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

  // Menus close after a click elsewhere, or with Esc.
  addEventListener("click", (e) => document.querySelectorAll(".menu[open]").forEach((m) => { if (!m.contains(e.target)) m.open = false; }));
  addEventListener("keydown", (e) => {
    const menu = e.key === "Escape" && document.querySelector(".menu[open]");
    if (!menu) return;
    e.preventDefault();
    menu.open = false;
    menu.querySelector("summary").focus();
  });

  document.querySelectorAll("[data-icon]").forEach((node) => node.prepend(icon(node.dataset.icon)));
  document.querySelectorAll("[data-face]").forEach((node) => node.append(face()));
  return { FORMATS, el, icon, number, roll, plural };
})();
