// Runs in the page before its own scripts, only while "Background data" is being collected.
// Keeps a copy of the JSON the page downloads, so data that is never fully drawn can still be saved.
(() => {
  const KEY = Symbol.for("webscrap.capture");
  if (window[KEY]) return;
  const store = [];
  let size = 0;
  Object.defineProperty(window, KEY, { value: store });
  const keep = (url, text) => {
    if (!text || store.length >= 300 || size + text.length > 20e6 || !/^\s*[[{]/.test(text)) return;
    size += text.length;
    store.push({ url: String(url), text });
  };

  const realFetch = window.fetch;
  window.fetch = async function (...args) {
    const response = await realFetch.apply(this, args);
    try {
      if (/json/i.test(response.headers.get("content-type") || "")) response.clone().text().then((t) => keep(response.url, t), () => {});
    } catch { /* never get in the page's way */ }
    return response;
  };
  const realOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (...args) {
    this.addEventListener("load", () => {
      try {
        if (this.responseType === "" || this.responseType === "text") keep(this.responseURL, this.responseText);
        else if (this.responseType === "json") keep(this.responseURL, JSON.stringify(this.response));
      } catch { /* never get in the page's way */ }
    });
    return realOpen.apply(this, args);
  };
})();
