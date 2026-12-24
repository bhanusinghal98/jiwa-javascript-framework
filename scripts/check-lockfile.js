// This runs before npm ci. Keep it independent of installed packages.
const { existsSync } = require("node:fs");
const { join } = require("node:path");

function checkLockfile(manifest, lock) {
  if (lock.lockfileVersion !== 3 || !lock.packages?.[""])
    throw Error("Expected an npm v3 lockfile with a root package.");

  for (const hook of [
    "preinstall",
    "install",
    "postinstall",
    "prepublish",
    "preprepare",
    "prepare",
    "postprepare",
  ]) {
    if (Object.hasOwn(manifest.scripts || {}, hook))
      throw Error("Review the new project install hook: " + hook);
  }

  for (const [path, pkg] of Object.entries(lock.packages)) {
    if (!path) continue;
    const names = path.replace(/^node_modules\//, "").split("/node_modules/");
    const name = names.at(-1);
    const file = name.split("/").at(-1);
    const url = `https://registry.npmjs.org/${name}/-/${file}-${pkg.version}.tgz`;
    if (
      pkg.link ||
      !path.startsWith("node_modules/") ||
      !names.every((n) => /^(?:@[\w-][\w.-]*\/)?[\w-][\w.-]*$/.test(n)) ||
      typeof pkg.version !== "string" ||
      !/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(pkg.version) ||
      pkg.resolved !== url ||
      typeof pkg.integrity !== "string" ||
      !/^sha512-[A-Za-z0-9+/]{86}==$/.test(pkg.integrity)
    )
      throw Error(
        "Check the registry tarball and SHA-512 integrity for " + path,
      );

    // Koffi declares a native build fallback. CI uses its prebuilt optional
    // packages and skips all install scripts, including this one.
    if (pkg.hasInstallScript && path !== "node_modules/koffi")
      throw Error("Review the new dependency install hook: " + path);
  }
}

function checkProject() {
  if (existsSync(join(__dirname, "../npm-shrinkwrap.json")))
    throw Error("npm-shrinkwrap.json would override package-lock.json.");
  checkLockfile(require("../package.json"), require("../package-lock.json"));
}

if (require.main === module) checkProject();
module.exports = { checkLockfile, checkProject };
