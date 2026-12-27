const message = document.getElementById("message");
const buttons = document.querySelectorAll("button[data-format]");
const PREVIEW = 300; // rows per section, so that big results still open quickly

(async () => {
  const data = await Store.load();
  if (!data) {
    message.textContent = "Nothing saved yet. Scrape a page first.";
    buttons.forEach((b) => (b.disabled = true));
    return;
  }
  const out = document.getElementById("out");
  const show = (limit) => { out.innerHTML = Formats.body(data, limit); }; // Formats.body escapes all page text.
  document.title = Formats.base(data); // Chrome suggests this as the PDF's file name.
  show(PREVIEW);

  const print = () => {
    message.textContent = 'Choose "Save as PDF" in the print window.';
    show(Infinity);
    addEventListener("afterprint", () => show(PREVIEW), { once: true });
    window.print();
  };
  buttons.forEach((b) => {
    b.onclick = async () => {
      if (b.dataset.format === "pdf") return print();
      try { message.textContent = `Saved ${await Store.download(data, b.dataset.format)}`; } catch (e) { message.textContent = `Couldn't save the file: ${e.message}`; }
    };
  });
  // Print once when opened for a PDF, not again on reload.
  if (new URLSearchParams(location.search).has("print") && !sessionStorage.printed) {
    sessionStorage.printed = "1";
    setTimeout(print, 100);
  }
})();
