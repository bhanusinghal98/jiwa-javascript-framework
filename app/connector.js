// ChatGPT sign-in goes through Codex, a program from OpenAI. People without it
// shouldn't need a terminal, so Opensky can fetch the pinned release itself.
// Only the signed program is taken out of OpenAI's package.
const fs = require("node:fs");
const path = require("node:path");
const { pipeline } = require("node:stream/promises");
const { Writable } = require("node:stream");
const { createGunzip } = require("node:zlib");
const { download, DownloadError } = require("./download");

const version = "0.178.0";
const builds = {
  "darwin-arm64": [
    "aarch64-apple-darwin",
    144187423,
    "q28a5045JXJ76XC+YkT/YdBg3Ua9VkycXxhK2YEO41FeTWoFA/Vypsd2xpfp6//+k8oQp9c+Enhkb0IesB0yQg==",
  ],
  "darwin-x64": [
    "x86_64-apple-darwin",
    155586237,
    "mJ/DMpC5UqlqcO44b0x50dNb674Ml4UZA44b5CmqqCm+PFcHUdQLkwprXF/moj+6H0MFapPKN4DX6eF3kE65sA==",
  ],
  "win32-x64": [
    "x86_64-pc-windows-msvc",
    169649929,
    "/U9I4O4fMDw6NHxvFhgtWnE0LVnQHIOz/dE8ktVFCH/K6dE/3AeDTa2/02KJ9/Itle7zxIyTjYepypJJmLnzAg==",
  ],
  "win32-arm64": [
    "aarch64-pc-windows-msvc",
    157676187,
    "Jjm78BUZa0emHO1MzFsmj/8M+rsmyUWcBvBJwILosu0CIqCZ894YyxEAI7Z/8a7Eebd1RgUgLJ8yNPoKOhfxCA==",
  ],
};
const exe = process.platform === "win32" ? ".exe" : "";
const program = "codex" + exe;
// Codex runs every tool call, Jiwa's desktop function included, through
// this helper. It must sit next to the program, or no tool call works.
const host = "codex-code-mode-host" + exe;
let folder = "";
function useConnectorFolder(dir) {
  folder = dir;
}
const connectorPath = () => folder && path.join(folder, version, program);
const hostPath = () => folder && path.join(folder, version, host);
// A copy fetched before the helper was taken out is missing it.
const connectorReady = () =>
  Boolean(folder) &&
  fs.existsSync(connectorPath()) &&
  fs.existsSync(hostPath());

// Reads the listed files out of a tar stream. Names in the archive never
// become paths: anything but the expected programs is skipped.
class Extract extends Writable {
  // wanted maps each name in the archive to the file it is written to.
  constructor(wanted) {
    super();
    Object.assign(this, { wanted, rest: Buffer.alloc(0), left: 0 });
    this.padding = 0;
    this.found = new Set();
  }
  _write(chunk, _, done) {
    try {
      this.take(chunk);
      done();
    } catch (error) {
      done(error);
    }
  }
  take(chunk) {
    let data = this.rest.length ? Buffer.concat([this.rest, chunk]) : chunk;
    while (data.length) {
      if (this.left) {
        const part = data.subarray(0, this.left);
        if (this.file != null) fs.writeSync(this.file, part);
        this.left -= part.length;
        data = data.subarray(part.length);
        if (!this.left && this.file != null) {
          fs.closeSync(this.file);
          this.file = null;
          this.found.add(this.name);
        }
        continue;
      }
      if (this.padding) {
        const skip = Math.min(this.padding, data.length);
        this.padding -= skip;
        data = data.subarray(skip);
        continue;
      }
      if (data.length < 512) break;
      const header = data.subarray(0, 512);
      data = data.subarray(512);
      if (header.every((byte) => !byte)) continue;
      const text = (from, to) =>
        header.toString("utf8", from, to).replace(/\0.*$/s, "");
      const size = parseInt(text(124, 136).trim(), 8);
      if (!(size >= 0) || size > 2e9) throw new DownloadError("changed");
      const prefix = text(345, 500);
      const name = (prefix ? prefix + "/" : "") + text(0, 100);
      this.left = size;
      this.padding = (512 - (size % 512)) % 512;
      if (this.wanted.has(name) && ["0", "\0", ""].includes(text(156, 157))) {
        this.name = name;
        this.file = fs.openSync(this.wanted.get(name), "w", 0o755);
      }
    }
    this.rest = data.length ? Buffer.from(data) : Buffer.alloc(0);
  }
  _destroy(error, done) {
    if (this.file != null) fs.closeSync(this.file);
    done(error);
  }
}
// files: [name in the archive, output] pairs. Every one must be there.
async function extractAll(archive, files) {
  const file = new Extract(
    new Map(files.map(([name, output]) => [name, output + ".new"])),
  );
  await pipeline(fs.createReadStream(archive), createGunzip(), file);
  if (files.some(([name]) => !file.found.has(name))) {
    for (const [, output] of files) fs.rmSync(output + ".new", { force: true });
    throw new DownloadError("changed");
  }
  for (const [, output] of files) fs.renameSync(output + ".new", output);
}
const extract = (archive, name, output) =>
  extractAll(archive, [[name, output]]);
async function installConnector({ signal, progress, request } = {}) {
  const build = builds[process.platform + "-" + process.arch];
  if (!build || !folder) throw new DownloadError("failed");
  const [target, size, digest] = build;
  const output = connectorPath();
  if (connectorReady()) return output;
  const archive = path.join(folder, version, "connector.tgz");
  await download(
    {
      url: `https://registry.npmjs.org/@openai/codex/-/codex-${version}-${process.platform}-${process.arch}.tgz`,
      size,
      algorithm: "sha512",
      encoding: "base64",
      digest,
    },
    archive,
    { signal, progress, request },
  );
  await extractAll(archive, [
    [`package/vendor/${target}/bin/${program}`, output],
    [`package/vendor/${target}/bin/${host}`, hostPath()],
  ]);
  fs.rmSync(archive, { force: true });
  // Earlier versions are no longer used.
  for (const name of fs.readdirSync(folder))
    if (name !== version)
      fs.rmSync(path.join(folder, name), { recursive: true, force: true });
  return output;
}
module.exports = {
  useConnectorFolder,
  connectorPath,
  connectorReady,
  installConnector,
  extract,
  extractAll,
};
