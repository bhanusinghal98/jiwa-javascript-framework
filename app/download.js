const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

class DownloadError extends Error {
  constructor(kind) {
    super("Download " + kind);
    this.kind = kind;
  }
}
// Fetch one pinned file. Nothing is used until its checksum matches, and a
// stopped download continues from the bytes already on disk.
async function download(
  item,
  file,
  { signal, progress, request = fetch } = {},
) {
  const { url, size, algorithm = "sha256", digest, encoding = "hex" } = item;
  const part = file + ".part";
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (fs.existsSync(file) && fs.statSync(file).size === size) {
    progress?.(size, size);
    return file;
  }
  let have = fs.existsSync(part) ? fs.statSync(part).size : 0;
  if (have > size) {
    fs.rmSync(part);
    have = 0;
  }
  const stat = fs.statfsSync(path.dirname(file));
  if (stat.bavail * stat.bsize < size - have + 200e6)
    throw new DownloadError("space");
  if (have < size) {
    // Give up when nothing arrives for half a minute, not on a slow line.
    const stalled = new AbortController();
    let timer;
    const alive = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stalled.abort(), 30000);
    };
    const handle = await fs.promises.open(part, "a");
    try {
      alive();
      const response = await request(url, {
        headers: have ? { Range: `bytes=${have}-` } : {},
        signal: AbortSignal.any([stalled.signal, ...(signal ? [signal] : [])]),
      });
      if (new URL(response.url || url).protocol !== "https:")
        throw new DownloadError("failed");
      if (have && response.status === 200) {
        await handle.truncate(0);
        have = 0;
      } else if (response.status !== (have ? 206 : 200))
        throw new DownloadError("failed");
      progress?.(have, size);
      for await (const chunk of response.body) {
        alive();
        signal?.throwIfAborted();
        have += chunk.length;
        if (have > size) throw new DownloadError("changed");
        await handle.write(chunk);
        progress?.(have, size);
      }
    } catch (error) {
      if (signal?.aborted) throw new DownloadError("cancelled");
      if (error instanceof DownloadError) throw error;
      throw new DownloadError(error.code === "ENOSPC" ? "space" : "stopped");
    } finally {
      clearTimeout(timer);
      await handle.close();
    }
    if (have < size) throw new DownloadError("stopped");
  }
  const hash = createHash(algorithm);
  for await (const chunk of fs.createReadStream(part, { signal }))
    hash.update(chunk);
  if (hash.digest(encoding) !== digest) {
    fs.rmSync(part, { force: true });
    throw new DownloadError("changed");
  }
  fs.renameSync(part, file);
  return file;
}
module.exports = { download, DownloadError };
