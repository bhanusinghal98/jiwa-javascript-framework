// Re-score saved normalized coordinates against the original PNGs. The logs
// keep the box and hit flag from the original run for independent comparison.
const fs = require("node:fs");
const path = require("node:path");
const { controls, score, fixture } = require("./pointing");
const root = require("./reference-data")("docs");
function rows(name) {
  return fs
    .readFileSync(path.join(root, "benchmarks", name + ".jsonl"), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
function median(numbers) {
  if (!numbers.length || !numbers.every(Number.isFinite))
    throw Error("Missing time");
  const sorted = numbers.toSorted((a, b) => a - b);
  return (
    (sorted[Math.floor((sorted.length - 1) / 2)] +
      sorted[Math.floor(sorted.length / 2)]) /
    2
  );
}
function scroll(data) {
  const [setup, ...trials] = data;
  if (!setup?.rounds || trials.length !== setup.rounds + 1)
    throw Error("Incomplete scroll log");
  for (const [i, row] of trials.entries()) {
    const down = i === 0 || i % 2 === 1;
    if (
      row.trial !== i ||
      row.warmup !== (i === 0) ||
      !row.ok ||
      row.direction !== (down ? "down" : "up") ||
      row.beforeY !== 560 ||
      !(down ? row.afterY > row.beforeY : row.afterY < row.beforeY) ||
      ![row.whisperMs, row.actionMs, row.paintMs].every(Number.isFinite) ||
      row.whisperMs > row.actionMs ||
      row.actionMs > row.paintMs
    )
      throw Error("Invalid scroll trial " + i);
  }
  const warm = trials.slice(1);
  const paint = warm.map((row) => row.paintMs);
  return {
    connection: setup.connection,
    runs: warm.length,
    actionMs: median(warm.map((row) => row.actionMs)),
    paintMs: median(paint),
    minMs: Math.min(...paint),
    maxMs: Math.max(...paint),
    under300: paint.filter((t) => t < 300).length,
  };
}
function pointing(name) {
  const [setup, ...runs] = rows(name);
  if (runs.length !== controls.length)
    throw Error("Unexpected fixture count for " + name);
  const results = controls.map(([screen, target, box], index) => {
    const entry = runs[index];
    if (entry.screen !== screen || entry.target !== target)
      throw Error("Unexpected target in " + name);
    const png = fs.readFileSync(fixture(screen));
    const { x, y, hit } = score(png, box, entry.point);
    return { screen, ms: entry.ms, x, y, original: entry.hit, hit };
  });
  const times = results.map((r) => r.ms);
  return {
    name,
    model: setup.model,
    medianMs: median(times),
    min: Math.min(...times),
    max: Math.max(...times),
    original: results.filter((r) => r.original).length,
    hits: results.filter((r) => r.hit).length,
    results,
  };
}
const vision = [
  ["qwen3-vl-2b", "Qwen3-VL 2B"],
  ["gemma3-4b", "Gemma 3 4B"],
  ["studio-qwen4", "Qwen4 35B-A3B"],
  ["qwen3-vl-4b", "Qwen3-VL 4B"],
  ["qwen3-vl-8b", "Qwen3-VL 8B"],
];
if (require.main === module) {
  console.table(
    ["scroll-chatgpt", "scroll-local"].map((file) => scroll(rows(file))),
  );
  const data = fs
    .readdirSync(path.join(root, "benchmarks"))
    .filter((f) => /^(?:qwen|gemma|studio).*\.jsonl$/.test(f))
    .map((f) => pointing(f.slice(0, -6)));
  console.table(data.map(({ results, ...run }) => run));
  for (const file of [
    "whisper",
    "whisper-repeat",
    "minicpm-start",
    "minicpm-warm",
    "minicpm-saver",
    "minicpm-saver-repeat",
  ]) {
    const attempts = rows(file).filter((r) => r.ms != null);
    const speech = file.startsWith("whisper");
    console.log(
      file,
      speech ? "warm median (ms)" : "median (ms)",
      median(attempts.slice(speech ? 1 : 0).map((s) => s.ms)),
      "correct",
      attempts.filter((s) => s.hit).length,
      "of",
      attempts.length,
    );
  }
  for (const provider of ["google", "openrouter"]) {
    const attempts = rows("gemini").filter((r) => r.provider === provider);
    console.log(
      provider,
      "setup (ms)",
      median(attempts.map((s) => s.setupMs)),
      "first action (ms)",
      median(attempts.map((s) => s.actionMs)),
    );
  }
  console.log("Local labels (ms)", median(rows("overlay")[0].labelMs));
}
module.exports = { rows, vision, pointing, median, scroll };
