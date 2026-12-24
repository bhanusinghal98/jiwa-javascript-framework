const test = require("node:test");
const assert = require("node:assert/strict");
const {
  median,
  rows,
  pointing,
  vision,
  scroll,
} = require("../scripts/results");
const { controls, score, fixture } = require("../scripts/pointing");
const fs = require("node:fs");
test("published scroll timings include both directions and exclude only the warm-up", () => {
  for (const [name, ms, min, max] of [
    ["chatgpt", 266, 265, 269],
    ["local", 267, 262.3, 270.9],
  ]) {
    const data = rows("scroll-" + name);
    const summary = scroll(data);
    assert.equal(summary.runs, 10);
    assert.equal(summary.under300, 10);
    assert.equal(Math.round(summary.paintMs), ms);
    assert.deepEqual([summary.minMs, summary.maxMs], [min, max]);
    assert.throws(() => scroll(data.slice(0, -1)), /Incomplete/);
    data.at(-1).afterY = 560;
    assert.throws(() => scroll(data), /Invalid/);
  }
});
test("the checkbox is scored at the image coordinates measured in Electron", () => {
  const png = fs.readFileSync(fixture("preferences"));
  const box = controls.find((c) => c[0] === "preferences")[2];
  assert.deepEqual(box, [844, 664, 877, 697]);
  assert.deepEqual(score(png, box, [894, 634]), { x: 858, y: 678, hit: true });
  assert.equal(score(png, box, [894, 668]).hit, false);
  assert.equal(score(png, box, null).hit, false);
});
test("published pointing scores preserve all coordinates and correct only the checkbox", () => {
  for (const [name] of [...vision, ["studio-qwen4-saver"]]) {
    const data = pointing(name);
    const gemma = name === "gemma3-4b";
    assert.equal(data.hits, gemma ? 1 : 7);
    assert.deepEqual(
      data.results.filter((r) => r.original !== r.hit).map((r) => r.screen),
      gemma ? [] : ["preferences"],
    );
  }
});
test("timings use the two middle values for an even number of runs", () => {
  assert.equal(
    median(
      rows("minicpm-warm")
        .filter((r) => r.hit)
        .map((r) => r.ms),
    ),
    1312,
  );
  assert.equal(
    median(
      rows("whisper")
        .slice(2)
        .map((r) => r.ms),
    ),
    369,
  );
  assert.equal(
    median(
      rows("gemini")
        .filter((r) => r.provider === "openrouter")
        .map((r) => r.actionMs),
    ),
    1159.5,
  );
});
