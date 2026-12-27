// Runs a scrape for the side panel. If one way of reading the page fails, it moves on to the next.
const Scraper = (() => {
  const Engine = globalThis.__webscrap; // here only used to join and tidy results
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const CAPTURE = "webscrap-capture";
  let stopping = false;

  // The user has to do something on the page first, so trying other methods would not help.
  class NeedsUser extends Error {}

  const within = (promise, ms) => Promise.race([promise, sleep(ms).then(() => { throw new Error("the page isn't responding"); })]);

  async function inject(tabId) {
    await within(chrome.scripting.executeScript({ target: { tabId, allFrames: true }, files: ["engine.js"] }), 10000);
  }
  // Calls an engine function in the page. Returns one { frameId, value } per frame that has the engine.
  async function ask(tabId, name, args = [], frameIds) {
    const results = await within(chrome.scripting.executeScript({
      target: frameIds ? { tabId, frameIds } : { tabId, allFrames: true },
      // Sent as text because Chrome would otherwise sort the fields by name and mix up the columns.
      func: (n, a) => (globalThis.__webscrap ? JSON.stringify(globalThis.__webscrap[n](...a) ?? null) : ""),
      args: [name, args],
    }), 20000);
    return results.filter((r) => r.result).map((r) => ({ frameId: r.frameId, value: JSON.parse(r.result) }));
  }

  async function loaded(tabId, longest = 25000) {
    for (const end = Date.now() + longest; Date.now() < end; await sleep(150)) {
      if ((await chrome.tabs.get(tabId)).status === "complete") return;
    }
  }

  async function readPage(tabId, options, report) {
    await inject(tabId);
    await ask(tabId, "start", [options]);
    let topDone = 0;
    for (;;) {
      await sleep(200);
      if (stopping) await ask(tabId, "stop");
      let states = await ask(tabId, "poll");
      const top = states.find((s) => s.frameId === 0)?.value;
      if (!top) throw Object.assign(new Error("the page changed while it was being read"), { moved: true });
      // Frames inside the page often load after it, so start reading those as they appear.
      await inject(tabId);
      const late = (await ask(tabId, "poll")).filter((s) => !s.value).map((s) => s.frameId);
      if (late.length && !stopping) await ask(tabId, "start", [options], late).catch(() => {});
      states = (await ask(tabId, "poll")).filter((s) => s.value);
      if (top.error) throw new Error(top.error);
      report(states.reduce((n, s) => n + s.value.rows, 0), top.note);
      if (top.done && !topDone) topDone = Date.now();
      // Frames inside the page may take longer. Give them a while, then go on without them.
      if (topDone && (states.every((s) => s.value.done) || Date.now() - topDone > 20000)) break;
    }
    const results = (await ask(tabId, "take")).filter((r) => r.value);
    const top = results.find((r) => r.frameId === 0).value;
    const rest = results.filter((r) => r.frameId !== 0 && r.value.state === "ok").map((r) => r.value.raw);
    const raw = Engine.merge([top.raw, ...rest], true);
    if (top.state !== "ok" && !Engine.countRows(raw)) {
      throw new NeedsUser({
        check: "This site wants to check that you're human. Complete the check on the page, then press Scrape again.",
        signin: "This page needs you to sign in. Sign in on the page, then press Scrape again.",
        pdf: "This is a PDF file, not a web page, so there is nothing to scrape. You can save it with Chrome's download button.",
        refused: "The site refused to show this page, so there is nothing to scrape.",
      }[top.state]);
    }
    return { raw, page: top.page, cut: top.cut };
  }

  async function goToNextPage(tabId) {
    const before = (await ask(tabId, "fingerprint", [], [0]))[0]?.value;
    let next = null;
    for (const { frameId } of await ask(tabId, "poll")) {
      next = (await ask(tabId, "next", [], [frameId]))[0]?.value;
      if (next) break;
    }
    if (!next) return false;
    if (!next.clicked) { await chrome.tabs.update(tabId, { url: next.href }); await sleep(300); await loaded(tabId); return true; }
    for (let began = Date.now(), opened = false; Date.now() - began < 15000; await sleep(250)) {
      let now;
      try { now = (await ask(tabId, "fingerprint", [], [0]))[0]?.value; } catch { continue; } // between two pages
      if (now !== before) { await loaded(tabId); return true; }
      if (!opened && next.href && Date.now() - began > 5000) { opened = true; await chrome.tabs.update(tabId, { url: next.href }); }
    }
    return false;
  }

  // Pictures that the engine doesn't list join the ones it does. Those without an address get a name instead.
  function addPictures(found, raw, pictures) {
    Object.assign(pictures.full, found.full);
    for (const r of raw.images || []) r[0] ||= found.names[r[1]] || "";
    const known = new Set((raw.images || []).map((r) => r[1])), names = new Map(Object.entries(pictures.stored).map(([name, contents]) => [contents, name]));
    const more = found.extra.filter(([, url]) => !known.has(url));
    let room = 1e8 - Object.values(pictures.stored).reduce((n, contents) => n + contents.length, 0); // enough for one result
    for (const [about, contents] of found.stored) {
      if (!names.has(contents) && (room -= contents.length) < 0) break;
      const name = names.get(contents) || `Inside the page #${names.size + 1}`;
      names.set(contents, name);
      pictures.stored[name] = contents;
      more.push([about, name]);
    }
    if (more.length) raw.images = [...(raw.images || []), ...more];
  }
  // What saving pictures needs later: the bigger versions, the ones without an address, and which picked columns hold pictures.
  function withPictures(data, pictures, { fields = [] }) {
    for (const s of data.sections) if (s.id === "custom") s.kinds = fields.map((f) => (f.mode === "image" ? "image" : ""));
    return { ...data, ...pictures };
  }

  // Reads the page, and the pages after it when asked to.
  async function readTab(tab, options, report) {
    const wantsData = options.types.includes("data") && /^https?:/.test(tab.url);
    let raw = {}, first = null, pages = 0, repeats = 0, note = "";
    const pictures = { full: {}, stored: {} };
    try {
      if (wantsData) {
        report("Reloading the page to watch what it downloads…");
        await chrome.scripting.unregisterContentScripts({ ids: [CAPTURE] }).catch(() => {});
        const { protocol, host } = new URL(tab.url);
        await chrome.scripting.registerContentScripts([{ id: CAPTURE, js: ["capture.js"], matches: [`${protocol}//${host}/*`], runAt: "document_start", world: "MAIN", allFrames: true, persistAcrossSessions: false }]);
        await chrome.tabs.reload(tab.id);
        await sleep(400);
        await loaded(tab.id);
      }
      while (!stopping) {
        const show = (rows, why) => {
          const total = Engine.countRows(raw) + rows;
          report(`${options.reach === "pages" ? `Page ${pages + 1}` : "Reading the page"}: ${total.toLocaleString()} rows${why ? `, ${why}` : ""}`);
        };
        let result;
        for (let attempt = 0; ; attempt++) {
          try { result = await readPage(tab.id, options, show); break; } catch (e) {
            if (!e.moved || attempt > 1) { if (pages) { note = `Stopped at page ${pages + 1}: ${e.message}`; break; } throw e; }
            await loaded(tab.id);
          }
        }
        if (!result) break;
        if (wantsData) {
          const caught = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, world: "MAIN", func: () => window[Symbol.for("webscrap.capture")] || [] });
          const sources = caught.flatMap((c) => c.result || []).map(({ url, text }) => ({ name: new URL(url).pathname.split("/").filter(Boolean).slice(-2).join("/") || "api", text }));
          result.raw.data = [...Engine.dataTables(sources), ...(result.raw.data || [])];
        }
        const found = await within(Images.onPage(tab.id, options.types.includes("images")), 20000).catch(() => null);
        if (found) addPictures(found, result.raw, pictures);
        first ||= result.page;
        if (result.cut) note = "This page is very long, so reading stopped after 4 minutes. There may be more.";
        const known = Engine.countRows(raw);
        raw = Engine.merge([raw, result.raw]);
        // One page without anything new can happen (some sites show page 1 twice). Two mean it goes round in a circle.
        if (!pages || Engine.countRows(raw) > known) { pages++; repeats = 0; } else if (++repeats > 1) break;
        if (options.reach !== "pages" || pages >= options.maxPages || stopping) break;
        await sleep(800); // go easy on the site
        if (!(await goToNextPage(tab.id))) break;
      }
    } finally {
      if (wantsData) chrome.scripting.unregisterContentScripts({ ids: [CAPTURE] }).catch(() => {});
    }
    const now = await chrome.tabs.get(tab.id);
    if (options.reach === "pages" && now.url !== tab.url) chrome.tabs.update(tab.id, { url: tab.url }); // back to where the user was
    return { raw, page: first, pages, note, pictures };
  }

  // Reads the words in screenshots of the page. The Python backup does the recognising.
  async function readScreen(tab, report) {
    const rows = [];
    const plain = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    for (let i = 0; !stopping; i++) {
      const [step] = await ask(tab.id, "screenStep", [i], [0]).catch(() => []);
      // A screenshot shows whichever tab is in front, so take it only while that is this one.
      const inFront = async () => (await chrome.tabs.get(tab.id)).active;
      let image = "";
      while (!image && !stopping) {
        if (!(await inFront())) { report("Paused. Go back to the page's tab to continue."); await sleep(400); continue; }
        report(`Reading the text on screen ${i + 1}…`);
        await sleep(700); // time to draw, and Chrome allows two screenshots a second
        image = await chrome.tabs.captureVisibleTab(tab.windowId, { format: "png" });
        if (!(await inFront())) image = "";
      }
      if (!image) break;
      const lines = await Helper.request("read-image", { image: image.slice(image.indexOf(",") + 1), first: i === 0, last: !step?.value.more });
      const recent = new Set(rows.slice(-15).map((r) => plain(r[1])));
      rows.push(...lines.filter((l) => !recent.has(plain(l))).map((l) => [String(i + 1), l]));
      if (!step?.value.more) break;
    }
    return rows;
  }

  const askPython = (tab, options, report) => Helper.request("scrape", { url: tab.url, options }, (text) => report(`Python backup: ${text}`));

  // options: { types, fields, listKey, reach: "now" | "page" | "pages", maxPages }
  // report(text, step, why): step is "page", "data", "python" or "screen". why is given when that step found nothing.
  // Returns { title, url, sections, missing, method, notes }.
  async function run(tab, options, report) {
    stopping = false;
    const tried = [];
    const on = (step) => (text) => report(text, step);
    const failed = (step, why, line = why) => { tried.push(line); report("", step, why); };
    const pageTypes = options.types.filter((t) => t !== "screen");
    let blocked = false;

    if (pageTypes.length) {
      try {
        const { raw, page, note, pictures } = await readTab(tab, { ...options, types: pageTypes }, on("page"));
        const notes = note ? [note] : [];
        if (options.types.includes("screen")) {
          try { raw.screen = await readScreen(tab, on("screen")); } catch (e) { notes.push(`Text in images: ${e.message}`); }
        }
        const data = withPictures(Engine.finalize(raw, page || { title: tab.title, url: tab.url }, options.types), pictures, options);
        const look = stopping ? null : (await ask(tab.id, "scan", [], [0]))[0]?.value;
        if (look?.drawn && !options.types.includes("screen")) notes.push('Part of this page is drawn as a picture. Tick "Text in images" to read that too.');
        if (data.sections.length) return { ...data, method: "page", notes };
        if (stopping) throw new NeedsUser("Stopped before anything was found.");
        // A readable page that simply has no tables is not a failure, so other methods would only waste time.
        const empty = (look?.counts.text || 0) < 40;
        if (!empty) return { ...data, method: "page", notes };
        failed("page", "It looks empty", "The page itself: it looks empty");
      } catch (e) {
        if (e instanceof NeedsUser) throw e;
        blocked = /cannot access|cannot be scripted|gallery|isn't responding|error page/i.test(e.message);
        const why = /cannot access|cannot be scripted|gallery/i.test(e.message) ? "Chrome blocks extensions here" : e.message;
        failed("page", why, `The page itself: ${why}`);
      }
      if (!blocked && !pageTypes.includes("data") && /^https?:/.test(tab.url) && !stopping) {
        try {
          const types = [...pageTypes, "data"];
          const { raw, page, pictures } = await readTab(tab, { ...options, types, patience: 4 }, on("data"));
          const data = withPictures(Engine.finalize(raw, page, types), pictures, options);
          if (data.sections.length) return { ...data, missing: [], method: "data", notes: [] };
          failed("data", "None found", "Background data: none found");
        } catch (e) {
          if (e instanceof NeedsUser) throw e;
          failed("data", e.message, `Background data: ${e.message}`);
        }
      }
      if (/^https?:/.test(tab.url) && !stopping) {
        try { return { ...(await runPython(tab, options, report)), tried }; } catch (e) { failed("python", e.message, e.missing ? e.message : `Python backup: ${e.message}`); }
      }
    }
    if (!stopping) {
      try {
        const rows = await readScreen(tab, on("screen"));
        if (rows.length) return { ...Engine.finalize({ screen: rows }, { title: tab.title, url: tab.url }, ["screen"]), method: "screen", notes: [], tried };
        failed("screen", "None found", "Text on screen: none found");
      } catch (e) {
        if (!e.missing) failed("screen", e.message, `Text on screen: ${e.message}`);
        else if (tried.length) report("", "screen", "Needs the Python backup");
        else failed("screen", e.message, "Text in images: the Python backup isn't set up yet.");
      }
    }
    throw Object.assign(new Error(stopping ? "Stopped." : "None of the methods could read this page."), { tried });
  }

  async function runPython(tab, options, report) {
    stopping = false;
    report("Starting the Python backup…", "python");
    const data = await askPython(tab, options, (text) => report(text, "python"));
    if (!data.sections.length) throw new Error("nothing found");
    return withPictures(data, {}, options);
  }

  return { run, runPython, inject, ask, NeedsUser, stop: () => { stopping = true; Helper.stop(); } };
})();
