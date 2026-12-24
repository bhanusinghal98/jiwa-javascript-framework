// Historical benchmark inputs are a development dependency, not app files.
// Use Git objects at a fixed revision, never code from a sibling working tree.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const revision = "8ffbe2c883efc585fba64ecfbaec617b4bfb1991";
const cache = path.join(__dirname, "../node_modules/.cache");
const inputs = [
  "LICENSE",
  "README.md",
  "DESIGN.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
  "ROADMAP.md",
  "SECURITY.md",
  "design",
  "test/design.test.js",
  "app/tokens.css",
  "app/i18n.js",
  "app/phrases.json",
  "app/commands.js",
  "app/main.js",
  "demo/desktop/README.md",
  "app/label.css",
  "app/controls/review.css",
  "app/bar.html",
  "app/overlay.html",
  "app/controls/review.html",
  "demo/README.md",
  "demo/report.cjs",
  "demo/results",
  "demo/desktop/run.json",
  "demo/desktop/cut.json",
  "docs/benchmarks",
  "docs/languages",
  "docs/*.md",
  "docs/banner.png",
  "docs/screenshots",
  "docs/demo/opensky.gif",
  "docs/demo/shopping-preview.jpg",
  "docs/demo/stargazing-preview.jpg",
  "docs/wallpapers/Orbit.jpg",
  "docs/wallpapers/index.html",
  "packaging/omarchy/opensky.lua",
];
const manifest = require("node:crypto")
  .createHash("sha256")
  .update(JSON.stringify(inputs))
  .digest("hex")
  .slice(0, 12);
const root = path.join(cache, "jiwa-reference-" + revision + "-" + manifest);
function prepare() {
  if (fs.existsSync(root)) return;
  fs.mkdirSync(cache, { recursive: true });
  const dir = fs.mkdtempSync(path.join(cache, "fixture-build-"));
  try {
    let source =
      process.env.JIWA_REFERENCE_ROOT ||
      path.resolve(__dirname, "../../opensky-review");
    const git = (...args) =>
      execFileSync("git", ["-C", source, ...args], {
        stdio: "inherit",
        windowsHide: true,
      });
    if (!fs.existsSync(source) && !process.env.JIWA_REFERENCE_ROOT) {
      source = path.join(dir, "git");
      fs.mkdirSync(source);
      git("init", "--bare", "--quiet");
      git(
        "fetch",
        "--depth=1",
        "--no-tags",
        "https://github.com/saadkamal/opensky.git",
        revision,
      );
    }
    const archive = path.join(dir, "data.tar");
    git("archive", "--format=tar", "-o", archive, revision, "--", ...inputs);
    const data = path.join(dir, "data");
    fs.mkdirSync(data);
    execFileSync("tar", ["-xf", archive, "-C", data], { windowsHide: true });
    fs.renameSync(data, root);
    console.log("Installed test fixtures for " + revision);
  } finally {
    if (
      path.dirname(fs.realpathSync(dir)) === fs.realpathSync(cache) &&
      path.basename(dir).startsWith("fixture-build-")
    )
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  }
}
if (require.main === module) prepare();
module.exports = (...parts) => path.join(root, ...parts);
