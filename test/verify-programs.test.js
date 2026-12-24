const { test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { verifyPrograms } = require("../scripts/verify-programs");
const { files, model } = require("../app/whisper");
const { program } = require("../app/on-device");
const { build } = require("../package.json");

const digest = createHash("sha256").update("model").digest("hex");
for (const [platform, key] of [
  ["darwin", "mac"],
  ["win32", "win"],
]) {
  const folders = {
    whisper: files(platform),
    llama: [program(platform), "LICENSE"],
  };
  test(`${key} packages only the expected speech and model files`, (t) => {
    const root = fs.mkdtempSync(join(tmpdir(), "opensky-programs-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const check = () => verifyPrograms(root, platform, digest);
    for (const [name, expected] of Object.entries(folders)) {
      fs.mkdirSync(join(root, name));
      for (const file of expected)
        fs.writeFileSync(
          join(root, name, file),
          file === model ? "model" : "fixture",
        );
    }
    check();
    for (const [name, expected] of Object.entries(folders)) {
      const stale = join(root, name, "old-server");
      fs.writeFileSync(stale, "fixture");
      assert.throws(check, /Unexpected file in/);
      fs.unlinkSync(stale);
      const needed = join(root, name, expected[0]);
      fs.unlinkSync(needed);
      assert.throws(check, /Missing (?:whisper|llama) component/);
      fs.writeFileSync(needed, "fixture");
    }
    fs.writeFileSync(join(root, "whisper", model), "other");
    assert.throws(check, /does not match its checksum/);
  });
  test(`${key} copies nothing else from the build folders`, () => {
    // Jiwa releases ship without the bundled servers. Any that come back
    // must still copy only their own files.
    for (const { to, filter } of build[key].extraResources ?? [])
      assert.deepEqual([...filter].sort(), [...folders[to]].sort());
  });
}
