const { createHash } = require("node:crypto");
const { existsSync, readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");
const { files, model, modelDigest } = require("../app/whisper");
const { program } = require("../app/on-device");

// The programs beside the app are signed with it. Compare each whole folder, so
// nothing left over from an earlier build can ship.
function verifyPrograms(root, platform, digest = modelDigest) {
  const folders = {
    whisper: files(platform),
    llama: [program(platform), "LICENSE"],
  };
  for (const [name, expected] of Object.entries(folders)) {
    const dir = join(root, name);
    const found = existsSync(dir) ? readdirSync(dir) : [];
    const missing = expected.find((file) => !found.includes(file));
    if (missing)
      throw Error(
        `Missing ${name} component ${missing}. Run npm run servers on the target platform before packaging.`,
      );
    const extra = found.find((file) => !expected.includes(file));
    if (extra) throw Error(`Unexpected file in ${name}: ${extra}`);
  }
  const data = readFileSync(join(root, "whisper", model));
  if (createHash("sha256").update(data).digest("hex") !== digest)
    throw Error("The packaged speech model does not match its checksum.");
}
module.exports = { verifyPrograms };
