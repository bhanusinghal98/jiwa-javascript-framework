const { lstatSync, readdirSync, readFileSync } = require("node:fs");
const { dirname, join, normalize } = require("node:path");
const asar = require("@electron/asar");

// Compare both ways. A build must neither omit a source file nor add code
// that wasn't in the source directory. Also inspect unpacked entries,
// including the Python helper that runs outside Electron on GNOME.
function verifySources(archive, project, external = []) {
  const expected = new Set();
  for (const dir of ["app", "assets"]) {
    for (const name of readdirSync(join(project, dir), { recursive: true })) {
      const path = join(dir, name);
      if (/(^|[\\/])(\.|__pycache__[\\/])/.test(name)) continue;
      const info = lstatSync(join(project, path));
      if (info.isDirectory()) continue;
      if (!info.isFile()) throw Error("Unexpected source link: " + path);
      expected.add(path);
    }
  }

  // Linux installs the app icon and Omarchy config beside the archive.
  for (const file of external) {
    const output = join(dirname(archive), file);
    if (
      !lstatSync(output).isFile() ||
      !readFileSync(output).equals(readFileSync(join(project, file)))
    )
      throw Error("External resource differs from source: " + file);
    expected.delete(normalize(file));
  }

  const entries = asar.listPackage(archive).map((s) => s.replaceAll("\\", "/"));
  const privateName =
    /\/(?:\.env(?:\..*)?|\.npmrc|\.git|\.ssh|id_rsa|credentials\.json|preferences\.json|[^/]+\.(?:pem|key|pfx|p12|mobileprovision|keystore|jks))(?:\/|$)/i;
  for (const entry of entries) {
    if (privateName.test(entry))
      throw Error("Private file in package: " + entry);
    if (!/^\/(app|assets)\//.test(entry)) continue;
    const path = normalize(entry.slice(1));
    const info = asar.statFile(archive, path, false);
    if (info.files) continue;
    if (info.link !== undefined || !expected.delete(path))
      throw Error("Unexpected packaged source: " + entry);
    const source = readFileSync(join(project, path));
    if (
      source.length !== info.size ||
      !source.equals(asar.extractFile(archive, path, false))
    )
      throw Error("Packaged file differs from source: " + entry);
  }
  if (expected.size)
    throw Error("Missing application file: " + expected.values().next().value);
  return entries;
}

module.exports = { verifySources };
