// Keeps the latest result on this computer so the preview page can show it. Each scrape replaces the last.
// Also saves results as files in the Downloads folder.
const Store = (() => {
  const open = () => new Promise((resolve, reject) => {
    const request = indexedDB.open("webscrap", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("results");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  const run = async (mode, work) => {
    const db = await open();
    try {
      return await new Promise((resolve, reject) => {
        const request = work(db.transaction("results", mode).objectStore("results"));
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
  };
  // report(done, total) follows the photos that go into a web page.
  async function download(data, format, report) {
    const files = format === "html" ? [await Paper.file(data, report)] : Formats.files(data, format);
    for (const f of files) {
      const url = URL.createObjectURL(new Blob([f.bytes || f.text], { type: f.mime }));
      await chrome.downloads.download({ url, filename: f.name });
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    }
    return files.length === 1 ? files[0].name : `${files.length} files`;
  }
  return { download, save: (data) => run("readwrite", (s) => s.put(data, "latest")), load: () => run("readonly", (s) => s.get("latest")) };
})();
