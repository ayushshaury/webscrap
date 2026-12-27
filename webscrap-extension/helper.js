// Talks to the Python backup. Chrome starts it when it is needed, once install.bat has been run.
const Helper = (() => {
  const waiting = new Map();
  let port = null, lastId = 0, idle = 0;

  function connect() {
    if (port) return port;
    port = chrome.runtime.connectNative("com.webscrap.helper");
    port.onMessage.addListener((m) => {
      const job = waiting.get(m.id);
      if (!job) return;
      if (m.progress) return job.onProgress?.(m.progress);
      if (m.of) { // long answers arrive in pieces
        job.parts.push(m.text);
        if (job.parts.length < m.of) return;
        m = { result: JSON.parse(job.parts.join("")) };
      }
      waiting.delete(job.id);
      if (m.error) job.reject(new Error(m.error)); else job.resolve(m.result);
    });
    port.onDisconnect.addListener(() => {
      const why = chrome.runtime.lastError?.message || "";
      port = null;
      const error = new Error(/not found|forbidden/i.test(why) ? "The Python backup isn't set up yet." : `The Python backup stopped. ${why}`.trim());
      error.missing = /not found|forbidden/i.test(why);
      waiting.forEach((job) => job.reject(error));
      waiting.clear();
    });
    return port;
  }
  // Chrome keeps the Python program running while we are connected, so hang up when it has nothing to do.
  function rest() {
    clearTimeout(idle);
    idle = setTimeout(() => { if (!waiting.size) { port?.disconnect(); port = null; } }, 20000);
  }
  function request(command, data = {}, onProgress) {
    return new Promise((resolve, reject) => {
      const id = ++lastId;
      waiting.set(id, { id, resolve, reject, onProgress, parts: [] });
      try { connect().postMessage({ id, command, ...data }); } catch (e) { waiting.delete(id); reject(e); }
    }).finally(rest);
  }
  return {
    request,
    isReady: () => request("hello").then(() => true, () => false),
    stop: () => { if (port && waiting.size) port.postMessage({ command: "stop" }); },
  };
})();
