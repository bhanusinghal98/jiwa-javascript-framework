const { createHash, randomUUID } = require("node:crypto");
const { open, writeFile } = require("node:fs/promises");
const path = require("node:path");
const plain = (s, n = 700) =>
  typeof s === "string"
    ? s
        .replace(/[\p{Cc}\p{Cf}\s]+/gu, " ")
        .trim()
        .slice(0, n)
    : "";
async function read(source, query, signal, request) {
  const lang = /\p{Script=Devanagari}/u.test(query) ? "hi" : "en";
  const wiki = source === "Wikipedia";
  const host = wiki ? lang + ".wikipedia.org" : "www.wikidata.org";
  const url = new URL("https://" + host + "/w/api.php");
  url.search = new URLSearchParams({
    format: "json",
    formatversion: "2",
    ...(wiki
      ? {
          action: "query",
          generator: "search",
          gsrnamespace: "0",
          gsrsearch: query,
          gsrlimit: "3",
          prop: "extracts",
          exlimit: "3",
          exintro: "1",
          explaintext: "1",
          exsentences: "3",
        }
      : {
          action: "wbsearchentities",
          language: lang,
          uselang: lang,
          search: query,
          limit: "3",
        }),
  }).toString();
  const res = await request(url, {
    signal,
    redirect: "error",
    credentials: "omit",
    headers: {
      "User-Agent": "JiwaDesktop/0.9 (https://github.com/AryaBandhu/jiwa)",
    },
  });
  if (!res.ok) throw Error("Source unavailable");
  let bytes = 0;
  const chunks = [];
  for await (const chunk of res.body) {
    signal.throwIfAborted();
    bytes += chunk.length;
    if (bytes > 512000) throw Error("Response too large");
    chunks.push(chunk);
  }
  const data = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  const list = wiki ? data.query?.pages : data.search;
  if (!Array.isArray(list)) return [];
  return list.slice(0, 3).flatMap((item) => {
    const id = wiki ? item.pageid : item.id;
    if (wiki ? !Number.isSafeInteger(id) || id <= 0 : !/^Q\d+$/.test(id))
      return [];
    const title = plain(wiki ? item.title : item.label, 100),
      body = plain(wiki ? item.extract : item.description);
    if (!title || !body) return [];
    return [
      {
        source,
        title,
        body,
        url: "https://" + host + (wiki ? "/?curid=" : "/wiki/") + id,
      },
    ];
  });
}
// Return plain excerpts and fixed source links only. No page content ever
// enters command parsing, voice context, IPC actions or an HTML template.
async function research(query, signal, request = fetch, onProgress = () => {}) {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(14000)]);
  const responses = await Promise.allSettled(
    ["Wikipedia", "Wikidata"].map((source) =>
      read(source, query, bounded, request).finally(() => {
        if (!signal.aborted) onProgress();
      }),
    ),
  );
  signal.throwIfAborted();
  const items = responses.flatMap((r) =>
    r.status === "fulfilled" ? r.value : [],
  );
  const count = new Set(items.map((item) => item.source)).size;
  return { items, status: ["unavailable", "partial", "ready"][count] };
}
const html = (s) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
function report(job, slides) {
  return (
    '<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'"><title>' +
    html(job.text) +
    "</title><style>body{max-width:52rem;margin:auto;padding:5vw;font:18px/1.6 system-ui;color:#172a3e}h1,h2{line-height:1.15}h1{font-size:2.5em}small,a{color:#166758}article{border-top:1px solid #cededb;padding:2em 0;break-inside:avoid}" +
    (slides
      ? "html{scroll-snap-type:y proximity}article,header{min-height:85vh;scroll-snap-align:start;break-after:page;display:grid;align-content:center;font-size:clamp(18px,2vw,30px)}"
      : "") +
    "</style><header><small>JIWA &nbsp; / &nbsp; RESEARCH &nbsp; · &nbsp; " +
    new Date(job.finished).toISOString().slice(0, 10) +
    "</small><h1>" +
    html(job.text) +
    "</h1><p>" +
    (job.status === "partial" ? "One source returned results. " : "") +
    "Source excerpts. Review the original pages before sharing.</p></header>" +
    job.items
      .map(
        (r, i) =>
          "<article><small>0" +
          (i + 1) +
          " &nbsp; / &nbsp; " +
          html(r.source) +
          "</small><h2>" +
          html(r.title) +
          "</h2><p>" +
          html(r.body) +
          '</p><a href="' +
          html(r.url) +
          '">View original and contributors</a> · ' +
          (r.source === "Wikipedia"
            ? '<a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>'
            : "CC0") +
          "</article>",
      )
      .join("")
  );
}
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
async function save(directory, content, kind) {
  const name =
    "Jiwa-" +
    kind +
    "-" +
    randomUUID().slice(0, 8) +
    (kind === "draft" ? ".eml" : ".html");
  const bytes = Buffer.from(content, "utf8");
  await writeFile(path.join(directory, name), bytes, {
    flag: "wx",
    mode: 0o600,
  });
  return { name, digest: hash(bytes), size: bytes.length };
}
const encode = (bytes) =>
  Buffer.from(bytes)
    .toString("base64")
    .match(/.{1,76}/g)
    .join("\r\n");
async function draft(directory, job, to) {
  if (
    typeof to !== "string" ||
    !/^[\w.+-]{1,64}@[a-z0-9.-]{1,160}\.[a-z]{2,24}$/i.test(to) ||
    /[\r\n]/.test(to)
  )
    throw Error("Enter one recipient address.");
  const file = job.document;
  if (!file || !/^Jiwa-(?:report|slides)-[0-9a-f]{8}\.html$/.test(file.name))
    throw Error("Save a report or slides first.");
  let bytes;
  try {
    const handle = await open(path.join(directory, file.name), "r");
    try {
      const info = await handle.stat();
      if (!info.isFile() || info.size !== file.size || info.size > 256000)
        throw Error();
      bytes = Buffer.alloc(file.size);
      await handle.read(bytes, 0, bytes.length, 0);
      if (hash(bytes) !== file.digest) throw Error();
    } finally {
      await handle.close();
    }
  } catch {
    throw Error(
      "This file changed or disappeared. Save a fresh report before attaching it.",
    );
  }
  const boundary = "jiwa_" + randomUUID();
  const mail = [
    "X-Unsent: 1",
    "To: " + to,
    "Subject: Jiwa research report",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="' + boundary + '"',
    "",
    "--" + boundary,
    "Content-Type: text/plain; charset=utf-8",
    "Content-Transfer-Encoding: base64",
    "",
    encode(
      "Here are the research notes for " +
        job.text +
        ". Please review the linked sources in the attachment.",
    ),
    "--" + boundary,
    'Content-Type: text/html; name="' + file.name + '"',
    'Content-Disposition: attachment; filename="' + file.name + '"',
    "Content-Transfer-Encoding: base64",
    "",
    encode(bytes),
    "--" + boundary + "--",
    "",
  ].join("\r\n");
  return save(directory, mail, "draft");
}
module.exports = { research, report, save, draft };
