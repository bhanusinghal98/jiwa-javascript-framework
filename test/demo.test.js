const test = require("node:test");
const assert = require("node:assert/strict");
const reference = require("../scripts/reference-data");
const { summarize } = require(reference("demo/report.cjs"));
const cues = require(reference("demo/results/cues.json"));
const gemini = require(reference("demo/results/gemini-4-live.json"));

test("the published recipe timings match the recorded commands", () => {
  for (const [name, count, all, visual] of [
    ["gemini-4-live", 10, 1261.5, 1232],
    ["gemini-3.8-live", 10, 1263.5, 1315.5],
    ["openrouter", 10, 1487, 1422],
    ["qwen-local", 10, 320, 1450.5],
    ["astra-fast", 7, 2942, 3676.5],
  ]) {
    const events = require(reference(`demo/results/${name}.json`));
    const result = summarize(events);
    assert.equal(result.correct, count, name);
    assert.equal(result.median, all, name);
    assert.equal(result.visual, visual, name);
    assert.equal(
      result.rows.filter((r) => r.ms === null).length,
      10 - count,
      name,
    );
    for (const [i, cue] of cues.entries()) {
      const event = events.find(
        (e) =>
          e.t >= cue.start &&
          e.t < (cues[i + 1]?.start ?? 60) &&
          (cue.text.endsWith("?")
            ? ["preview", "done"].includes(e.kind)
            : e.kind === "act"),
      );
      if (event) {
        const elapsed = Math.round(event.t * 1000) - cue.lastSpeechMs;
        assert.ok(Math.abs(result.rows[i].ms - elapsed) <= 1, name);
      }
    }
  }
});

test("an extra scroll, a reversed scroll or a missed label fails its turn", () => {
  const scroll = gemini.find((e) => e.kind === "act");
  const extra = [...gemini, scroll];
  const reversed = gemini.map((e) =>
    e === scroll ? { ...e, value: { action: "scroll", dy: -600 } } : e,
  );
  const miss = gemini.map((e) =>
    e.kind === "hit" && e.t < 35 ? { ...e, value: false } : e,
  );
  for (const tape of [extra, reversed, miss])
    assert.equal(summarize(tape).correct, 9);
  assert.equal(summarize([]).median, null);
});
