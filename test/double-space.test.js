const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DoubleTap,
  watchDoubleSpace,
  windowsSpaceKey,
} = require("../app/double-space");

// Feeds DoubleTap a timeline of space bar presses, sampled like the watcher.
// Each press is [down, up] in ms and the key count when it went down; a
// fourth item holds a modifier, a fifth makes it another key, not Space.
// Counts double taps, or single ones with { tap: "single" }.
function play(presses, options = {}) {
  const taps = new DoubleTap();
  let fired = 0;
  const end = Math.max(...presses.map(([, up]) => up)) + 600;
  for (let now = 0; now <= end; now += 15) {
    const press = presses.find(
      ([down, up, , , other]) => !other && now >= down && now < up,
    );
    const sample = {
      pressed: !!press,
      count: press
        ? press[2]
        : Math.max(0, ...presses.filter(([d]) => d <= now).map((p) => p[2])),
      modifiers: !!(press && press[3]) || !!options.modifiers,
    };
    if (taps.sample(sample, now) === (options.tap || "double")) fired++;
  }
  return fired;
}

test("two quick taps on Space toggle once", () => {
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 2],
    ]),
    1,
  );
});

test("a key counter that trails the key still counts", () => {
  // The second press shows before the keyboard counted it.
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 1],
    ]),
    1,
  );
});

test("taps too far apart are just two spaces", () => {
  assert.equal(
    play([
      [0, 90, 1],
      [700, 790, 2],
    ]),
    0,
  );
});

test("another key between the spaces is ordinary typing", () => {
  // "a b": the count went up by two between the space presses.
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 3],
    ]),
    0,
  );
});

test("two spaces typed after a word or a full stop are just typing", () => {
  // “end.  Next”: the full stop, then two quick spaces.
  assert.equal(
    play([
      [30, 90, 1, false, true],
      [180, 260, 2],
      [350, 430, 3],
    ]),
    0,
  );
  // A pause after typing, then a double tap, does start Jiwa.
  assert.equal(
    play([
      [30, 90, 1, false, true],
      [600, 690, 2],
      [840, 930, 3],
    ]),
    1,
  );
});

test("Space with a modifier is a shortcut, not a tap", () => {
  assert.equal(
    play([
      [0, 90, 1, true],
      [240, 330, 2, true],
    ]),
    0,
  );
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 2, true],
    ]),
    0,
  );
});

test("holding Space is not a tap", () => {
  assert.equal(
    play([
      [0, 600, 1],
      [700, 790, 2],
    ]),
    0,
  );
});

test("a third quick tap does not toggle back at once", () => {
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 2],
      [480, 570, 3],
    ]),
    1,
  );
  // Four taps make two pairs.
  assert.equal(
    play([
      [0, 90, 1],
      [240, 330, 2],
      [480, 570, 3],
      [720, 810, 4],
    ]),
    2,
  );
});

test("the watcher reads the keyboard and survives a failed read", async () => {
  const states = [
    new Error("not available"),
    { pressed: true, count: 1, modifiers: false },
    { pressed: false, count: 1, modifiers: false },
    { pressed: true, count: 2, modifiers: false },
  ];
  let now = 0;
  let toggled = 0;
  const done = new Promise((resolve) => {
    const stop = watchDoubleSpace(
      () => {
        now += 15;
        const state = states.shift() ?? {
          pressed: false,
          count: 2,
          modifiers: false,
        };
        if (state instanceof Error) throw state;
        return state;
      },
      () => {
        toggled++;
        stop();
        resolve();
      },
      { every: 1, now: () => now },
    );
  });
  await done;
  assert.equal(toggled, 1);
});

// Windows: keys held at each moment, as GetAsyncKeyState reports them.
function windowsPlay(presses, tap = "double") {
  const keys = new Set();
  const read = windowsSpaceKey((vk) => (keys.has(vk) ? -32768 : 0));
  const taps = new DoubleTap();
  let fired = 0;
  const end = Math.max(...presses.map(([, up]) => up)) + 600;
  for (let now = 0; now <= end; now += 15) {
    keys.clear();
    for (const [down, up, vk] of presses)
      if (now >= down && now < up) keys.add(vk);
    if (taps.sample(read(), now) === tap) fired++;
  }
  return fired;
}

test("Windows counts its own key presses for double Space", () => {
  assert.equal(
    windowsPlay([
      [0, 90, 0x20],
      [240, 330, 0x20],
    ]),
    1,
  );
  // “a” then two spaces is typing. The first sample is the baseline, so the
  // letter comes after it.
  assert.equal(
    windowsPlay([
      [30, 90, 0x41],
      [120, 180, 0x20],
      [270, 330, 0x20],
    ]),
    0,
  );
  // A letter between the taps.
  assert.equal(
    windowsPlay([
      [0, 90, 0x20],
      [150, 200, 0x41],
      [260, 330, 0x20],
    ]),
    0,
  );
  // Win + Space switches the keyboard language.
  assert.equal(
    windowsPlay([
      [0, 400, 0x5b],
      [50, 120, 0x20],
      [240, 330, 0x20],
    ]),
    0,
  );
});

test("the Windows reader counts each press once, however long it is held", () => {
  const keys = new Set([0x41]);
  const read = windowsSpaceKey((vk) => (keys.has(vk) ? -1 : 1));
  assert.deepEqual(read(), { pressed: false, count: 1, modifiers: false });
  assert.equal(read().count, 1);
  keys.add(0x20);
  assert.deepEqual(read(), { pressed: true, count: 2, modifiers: false });
  keys.clear();
  keys.add(0x11);
  assert.deepEqual(read(), { pressed: false, count: 2, modifiers: true });
});

const single = { tap: "single" };

test("one tap on its own is a single tap, once the pair's time has passed", () => {
  assert.equal(play([[0, 90, 1]], single), 1);
  // Nothing before the time for a second tap has passed.
  const taps = new DoubleTap();
  const states = [
    [0, true, 1],
    [90, false, 1],
    [480, false, 1],
  ];
  for (const [now, pressed, count] of states)
    assert.equal(taps.sample({ pressed, count, modifiers: false }, now), false);
  assert.equal(
    taps.sample({ pressed: false, count: 1, modifiers: false }, 525),
    "single",
  );
  assert.equal(
    taps.sample({ pressed: false, count: 1, modifiers: false }, 540),
    false,
  );
});

test("a double tap is never also a single one", () => {
  const pair = [
    [0, 90, 1],
    [240, 330, 2],
  ];
  assert.equal(play(pair), 1);
  assert.equal(play(pair, single), 0);
  // A third tap straight after the pair isn't a single either.
  assert.equal(play([...pair, [480, 560, 3]], single), 0);
});

test("spaces in typing are never single taps", () => {
  // “word ”: the space follows a letter.
  assert.equal(
    play(
      [
        [30, 90, 1, false, true],
        [120, 180, 2],
      ],
      single,
    ),
    0,
  );
  // “ word”: a letter follows the space.
  assert.equal(
    play(
      [
        [0, 80, 1],
        [300, 360, 2, false, true],
      ],
      single,
    ),
    0,
  );
  // Held down, or with a modifier.
  assert.equal(play([[0, 500, 1]], single), 0);
  assert.equal(play([[0, 90, 1, true]], single), 0);
});

test("the watcher reports a single tap separately", async () => {
  const states = [
    { pressed: true, count: 1, modifiers: false },
    { pressed: false, count: 1, modifiers: false },
  ];
  let now = 0;
  const heard = [];
  await new Promise((resolve) => {
    const stop = watchDoubleSpace(
      () => {
        now += 100;
        return states.shift() ?? { pressed: false, count: 1, modifiers: false };
      },
      () => heard.push("double"),
      {
        every: 1,
        now: () => now,
        onSingle: () => {
          heard.push("single");
          stop();
          resolve();
        },
      },
    );
  });
  assert.deepEqual(heard, ["single"]);
});

test("Windows hears a single tap too", () => {
  assert.equal(windowsPlay([[30, 120, 0x20]], "single"), 1);
  assert.equal(
    windowsPlay(
      [
        [30, 120, 0x20],
        [300, 360, 0x41],
      ],
      "single",
    ),
    0,
  );
});
