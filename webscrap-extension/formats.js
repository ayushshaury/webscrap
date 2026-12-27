// Turns a result into files. files(data, format) returns [{ name, mime, text }] or, for Excel, [{ name, mime, bytes }].
const Formats = (() => {
  const base = (d) => d.title.replace(/[\\/:*?"<>|~\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80).replace(/^[. ]+|[. ]+$/g, "") || "webscrap";
  const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // Text starting with = @ + - can run as a formula in Excel, so it gets a leading quote.
  // Plain numbers and phone numbers are left alone.
  const csvCell = (v) => {
    let s = String(v);
    if (/^[=@\t\r]/.test(s) || (/^[+-]/.test(s) && !/^[+-][\d\s().,%-]+$/.test(s))) s = "'" + s;
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = (d) => d.sections.map((s) => ({
    name: `${base(d)}${d.sections.length > 1 ? ` - ${s.id}` : ""}.csv`,
    mime: "text/csv",
    text: "\ufeff" + [s.columns, ...s.rows].map((r) => r.map(csvCell).join(",")).join("\r\n"),
  }));

  function json(d) {
    const toObjects = (s) => {
      const names = [];
      s.columns.forEach((c) => {
        let n = c, i = 2;
        while (names.includes(n)) n = `${c} ${i++}`;
        names.push(n);
      });
      return s.rows.map((r) => Object.fromEntries(names.map((n, i) => [n, r[i]])));
    };
    const out = { title: d.title, url: d.url, scrapedAt: d.scrapedAt, data: Object.fromEntries(d.sections.map((s) => [s.id, toObjects(s)])) };
    return [{ name: `${base(d)}.json`, mime: "application/json", text: JSON.stringify(out, null, 2) }];
  }

  const mdText = ([kind, text]) => {
    if (kind.startsWith("Heading")) return `${"#".repeat(Math.min(6, +kind.slice(-1) + 2))} ${text}`;
    if (kind === "List item") return `- ${text}`;
    if (kind === "Quote") return `> ${text}`;
    if (kind === "Code") return "```\n" + text + "\n```";
    return text;
  };
  function md(d) {
    const cell = (v) => String(v).replace(/\|/g, "\\|").replace(/\s*\n\s*/g, " ");
    const line = (r) => `| ${r.map(cell).join(" | ")} |`;
    const parts = d.sections.map((s) => `## ${s.title}\n\n` + (s.id === "text"
      ? s.rows.map((r, i) => (i ? (r[0] === "List item" && s.rows[i - 1][0] === "List item" ? "\n" : "\n\n") : "") + mdText(r)).join("")
      : [line(s.columns), line(s.columns.map(() => "---")), ...s.rows.map(line)].join("\n")));
    return [{ name: `${base(d)}.md`, mime: "text/markdown", text: `# ${d.title}\n\nSource: <${d.url}>\n\n${parts.join("\n\n")}\n` }];
  }

  const txt = (d) => [{
    name: `${base(d)}.txt`, mime: "text/plain",
    text: `${d.title}\n${d.url}\n\n` + d.sections.map((s) => `${s.title.toUpperCase()}\n\n` + (s.id === "text" || s.id === "screen"
      ? s.rows.map((r) => r[1]).join(s.id === "text" ? "\n\n" : "\n")
      : s.rows.map((r) => r.map((v, i) => (v === "" ? "" : `${s.columns[i]}: ${v}`)).filter(Boolean).join("\n")).join("\n\n"))).join("\n\n\n") + "\n",
  }];

  // One Excel file with a sheet per kind of data.
  function xlsx(d) {
    const xml = (s) => escapeHtml(String(s).slice(0, 32000).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "").toWellFormed());
    const column = (i) => (i >= 26 ? column(Math.floor(i / 26) - 1) : "") + String.fromCharCode(65 + (i % 26));
    const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
    const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
    const RELS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
    const PACK = "http://schemas.openxmlformats.org/package/2006";
    const names = [];
    for (const s of d.sections) {
      const clean = s.title.replace(/[[\]:*?/\\']/g, " ").replace(/\s+/g, " ").trim().slice(0, 28) || "Data";
      let name = clean, i = 2;
      while (names.some((n) => n.toLowerCase() === name.toLowerCase())) name = `${clean.slice(0, 26)} ${i++}`;
      names.push(name);
    }
    const sheet = (s) => {
      const cell = (v, r, c, bold) => {
        if (v === "") return "";
        const ref = `r="${column(c)}${r}"${bold ? ' s="1"' : ""}`;
        return !bold && /^-?(0|[1-9]\d{0,14})(\.\d{1,10})?$/.test(v) ? `<c ${ref}><v>${v}</v></c>` : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${xml(v)}</t></is></c>`;
      };
      const widths = s.columns.map((name, c) => Math.min(60, Math.max(8, String(name).length, ...s.rows.slice(0, 200).map((r) => String(r[c]).length)) + 2));
      return `${HEAD}<worksheet xmlns="${MAIN}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
        `<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join("")}</cols><sheetData>` +
        [s.columns, ...s.rows.slice(0, 1048575)].map((r, y) => `<row r="${y + 1}">${r.map((v, x) => cell(v, y + 1, x, y === 0)).join("")}</row>`).join("") + "</sheetData></worksheet>";
    };
    const files = [
      ["[Content_Types].xml", `${HEAD}<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`],
      ["_rels/.rels", `${HEAD}<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${RELS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
      ["xl/workbook.xml", `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${RELS}"><bookViews><workbookView/></bookViews><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets></workbook>`],
      ["xl/_rels/workbook.xml.rels", `${HEAD}<Relationships xmlns="${PACK}/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")}<Relationship Id="rId${names.length + 1}" Type="${RELS}/styles" Target="styles.xml"/></Relationships>`],
      ["xl/styles.xml", `${HEAD}<styleSheet xmlns="${MAIN}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`],
      ...d.sections.map((s, i) => [`xl/worksheets/sheet${i + 1}.xml`, sheet(s)]),
    ];
    return [{ name: `${base(d)}.xlsx`, mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", bytes: zip(files) }];
  }

  // An uncompressed zip archive, which is the container Excel files use.
  function zip(files) {
    const encoder = new TextEncoder();
    const table = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n; });
    const checksum = (bytes) => { let c = -1; for (const b of bytes) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const record = (size, fields) => {
      const view = new DataView(new ArrayBuffer(size));
      for (const [at, bytes, value] of fields) bytes === 4 ? view.setUint32(at, value, true) : view.setUint16(at, value, true);
      return new Uint8Array(view.buffer);
    };
    const parts = [], directory = [];
    let offset = 0;
    for (const [path, text] of files) {
      const name = encoder.encode(path), data = encoder.encode(text);
      // Shared by both headers: version, flags (UTF-8 names), method, time, date, checksum, sizes, name length.
      const common = (at) => [[at, 2, 20], [at + 2, 2, 0x800], [at + 4, 2, 0], [at + 6, 2, 0], [at + 8, 2, 33], [at + 10, 4, checksum(data)], [at + 14, 4, data.length], [at + 18, 4, data.length], [at + 22, 2, name.length]];
      directory.push(record(46, [[0, 4, 0x02014b50], [4, 2, 20], ...common(6), [42, 4, offset]]), name);
      parts.push(record(30, [[0, 4, 0x04034b50], ...common(4)]), name, data);
      offset += 30 + name.length + data.length;
    }
    const size = directory.reduce((n, p) => n + p.length, 0);
    const end = record(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, size], [16, 4, offset]]);
    const out = new Uint8Array(offset + size + 22);
    let at = 0;
    for (const p of [...parts, ...directory, end]) { out.set(p, at); at += p.length; }
    return out;
  }

  function body(d, limit = Infinity) {
    const cell = (v) => /^https?:\/\/\S+$/.test(v) ? `<a href="${escapeHtml(v)}" rel="noreferrer" target="_blank">${escapeHtml(v)}</a>` : escapeHtml(v);
    const para = ([kind, text]) => {
      const t = escapeHtml(text);
      if (kind.startsWith("Heading")) { const n = Math.min(6, +kind.slice(-1) + 2); return `<h${n}>${t}</h${n}>`; }
      if (kind === "List item") return `<p class="li">• ${t}</p>`;
      if (kind === "Quote") return `<blockquote>${t}</blockquote>`;
      if (kind === "Code") return `<pre>${t}</pre>`;
      return `<p>${t}</p>`;
    };
    return `<h1>${escapeHtml(d.title)}</h1><p class="src"><a href="${escapeHtml(d.url)}" rel="noreferrer" target="_blank">${escapeHtml(d.url)}</a></p>` +
      d.sections.map((s) => `<section><h2>${escapeHtml(s.title)}</h2>` +
        (s.rows.length > limit ? `<p class="src">Showing the first ${limit.toLocaleString()} of ${s.rows.length.toLocaleString()} rows. Saved files include all of them.</p>` : "") +
        (s.id === "text"
          ? s.rows.slice(0, limit).map(para).join("")
          : `<div class="scroll"><table><thead><tr>${s.columns.map((c) => `<th>${escapeHtml(c)}</th>`).join("")}</tr></thead><tbody>${
              s.rows.slice(0, limit).map((r) => `<tr>${r.map((v) => `<td>${cell(v)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`) + "</section>").join("");
  }
  const html = (d) => [{
    name: `${base(d)}.html`, mime: "text/html",
    text: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapeHtml(d.title)}</title><style>body{font:16px/1.6 system-ui,sans-serif;max-width:1000px;margin:40px auto;padding:0 16px}h1{line-height:1.25}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:6px 10px;text-align:left;vertical-align:top;overflow-wrap:anywhere}pre{white-space:pre-wrap}tr{break-inside:avoid}</style></head><body>${body(d)}</body></html>`,
  }];

  const makers = { csv, xlsx, json, md, txt, html };
  return { files: (data, format) => makers[format](data), body, base };
})();
