const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync, readdirSync, existsSync } = require("node:fs");
const { join, resolve } = require("node:path");
const { local } = require("../app/commands");
const { languageCode } = require("../app/languages");
const phrases = require("../app/phrases.json");
const { defaults } = require("../app/providers");

const root = require("../scripts/reference-data")("docs/languages");
const guides = readdirSync(root).filter(
  (f) => f.endsWith(".md") && f !== "README.md",
);

test("the language index links every translated README and its examples work", () => {
  const index = readFileSync(join(root, "README.md"), "utf8");
  for (const file of ["README.md", ...guides]) {
    const page = readFileSync(join(root, file), "utf8");
    if (file !== "README.md") {
      const id = file.slice(0, -3);
      assert.ok(index.includes("](" + file + ")"), file);
      assert.equal(languageCode(id), id);
      assert.ok(page.includes("Settings") && page.includes("Language"), file);
      const sample = page
        .split("\n")
        .find((line) => line.includes("Skip for now"));
      assert.ok(sample, file);
      const greeting = /`(label [^`]+)`/.exec(sample);
      assert.equal(local(greeting[1], id).action, "label", file);
      assert.ok(sample.includes("`open downloads`"), file);
      assert.deepEqual(
        local("open downloads", id),
        {
          action: "open",
          text: "downloads",
        },
        file,
      );
      if (phrases[id]) {
        assert.ok(
          [...page.matchAll(/`([^`]+)`/g)].some(
            ([, command]) => local(command, id)?.action === "scroll",
          ),
          file,
        );
      }
    }
    for (const [, ref] of page.matchAll(
      /(?:\]\(|(?:src|href)=")(?!https?:|#)([^#")]+)/g,
    ))
      assert.ok(existsSync(resolve(root, ref)), file + " → " + ref);
  }
});

test("translated contents links point to sections in the same guide", () => {
  for (const file of guides) {
    const page = readFileSync(join(root, file), "utf8");
    const ids = [...page.matchAll(/<a id="([^"]+)">/g)].map((m) => m[1]);
    assert.equal(new Set(ids).size, ids.length, file);
    for (const [, fragment] of page.matchAll(/\]\(#([^)]+)\)/g))
      assert.ok(ids.includes(fragment), file + " → #" + fragment);
  }
});

test("README animations and play previews link to their own players", () => {
  for (const file of ["../../README.md", ...guides]) {
    const page = readFileSync(join(root, file), "utf8");
    assert.match(
      page,
      /href="https:\/\/saadkamal\.github\.io\/opensky\/#demo"><img src="(?:docs|\.\.)\/demo\/opensky\.gif"/,
      file,
    );
    for (const [demo, anchor] of [
      ["shopping", "demo"],
      ["stargazing", "stargazing"],
    ]) {
      const link = `/demo/${demo}-preview.jpg)](https://saadkamal.github.io/opensky/#${anchor})`;
      assert.ok(page.includes(link), file + " → " + demo);
    }
  }
});

test("translated READMEs keep installation, provider and support details current", () => {
  const downloads = (page) =>
    new Set(
      page.match(
        /https:\/\/github\.com\/saadkamal\/opensky\/releases\/download\/[^)\s"]+/g,
      ),
    );
  const expected = downloads(
    readFileSync(join(root, "../../README.md"), "utf8"),
  );
  assert.ok(expected.size > 0);
  const providers = {
    gemini: "Google AI Studio",
    routerlive: "OpenRouter",
    api: "OpenAI API",
    vercel: "Vercel AI Gateway",
    openrouter: "OpenRouter API",
  };
  for (const file of guides) {
    const page = readFileSync(join(root, file), "utf8");
    assert.deepEqual(downloads(page), expected, file);
    for (const term of [
      "Check for Updates",
      "npm ci",
      "npm start",
      "MiniCPM",
      "Whisper",
      "../screenshots/permissions.png",
      "../commands.md",
      "../latency.md",
      "../costs.md",
      "../../CONTRIBUTING.md",
      "../../LICENSE",
      "#stargazing",
    ])
      assert.ok(page.includes(term), file + " → " + term);
    const rows = page.split("\n").filter((line) => line.startsWith("|"));
    for (const [id, label] of Object.entries(providers)) {
      const model = "`" + defaults[id] + "`";
      assert.ok(
        rows.some((row) => row.includes(label) && row.includes(model)),
        file + " → " + label + " " + model,
      );
    }
  }
});
