const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { validate } = require("../app/commands");
const reference = require("../scripts/reference-data");
const run = require(reference("demo/desktop/run.json"));
const edit = require(reference("demo/desktop/cut.json"));

test("both guest copies match the gallery and the active background uses Pictures", () => {
  const gallery = reference("docs/wallpapers");
  const digest = createHash("sha256")
    .update(readFileSync(join(gallery, "Orbit.jpg")))
    .digest("hex");
  assert.equal(run.files["Downloads/Orbit.jpg"], digest);
  assert.equal(run.files["Pictures/Orbit.jpg"], digest);
  assert.equal(run.wallpaper, "/home/sky/Pictures/Orbit.jpg");
  assert.match(
    readFileSync(join(gallery, "index.html"), "utf8"),
    /download="Orbit.jpg"/,
  );
});

test("the desktop recording preserves each command, action order and median wait", () => {
  const waits = [];
  assert.deepEqual(
    edit.lines.slice(1, -1).map((l) => l.text),
    run.commands.map((c) => c.speech),
  );
  for (const [i, command] of run.commands.entries()) {
    const { actions, startMs, endMs } = command;
    assert.ok(startMs < endMs);
    const next = run.commands[i + 1]?.startMs ?? run.durationMs;
    let previous = endMs;
    for (const { atMs, steps } of actions) {
      assert.ok(atMs > previous && atMs < next);
      validate(steps);
      previous = atMs;
    }
    waits.push(actions[0].atMs - endMs);
  }
  assert.deepEqual(waits, [2468, 3045, 3415, 3531, 4035, 3569]);
  waits.sort((a, b) => a - b);
  assert.equal((waits[2] + waits[3]) / 2, 3473);
  const copy = run.commands[4].actions[0].steps;
  assert.deepEqual(
    copy.map((s) => s.text || s.action),
    ["click", "primary+c", "click", "primary+v"],
  );
});
