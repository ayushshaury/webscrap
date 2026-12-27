// Light or dark. "auto" follows the browser. Runs before the page is drawn, so the wrong colours never flash up.
const Theme = (() => {
  const browser = matchMedia("(prefers-color-scheme: dark)");
  const choice = () => (["light", "dark"].includes(localStorage.getItem("theme")) ? localStorage.getItem("theme") : "auto");
  const apply = () => {
    const now = choice();
    document.documentElement.dataset.theme = now === "auto" ? (browser.matches ? "dark" : "light") : now;
    dispatchEvent(new Event("theme"));
  };
  apply();
  browser.addEventListener("change", apply);
  addEventListener("storage", apply); // chosen in the panel or on the data page: the other one follows
  return { choice, set: (value) => { localStorage.setItem("theme", value); apply(); } };
})();
