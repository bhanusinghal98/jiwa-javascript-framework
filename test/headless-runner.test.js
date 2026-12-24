const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { EventEmitter } = require("node:events");
const { createRunner } = require("../app/headless/runner");
const { createOpen } = require("../app/headless/open");
const { windowsApps } = require("../app/windows-apps");

const bounds = { x: 100, y: 50, width: 1280, height: 800 };

// The pointer follows driver.move. `drift` lets a test play the user.
function desk({ start = { x: 200, y: 200 }, typing = false } = {}) {
  const log = [];
  const state = { pointer: start, drift: null, reads: 0 };
  const driver = {
    typing: () => typing,
    move: async (p) => {
      log.push(["move", p.x, p.y]);
      state.pointer = p;
    },
    click: async (p, button, count) =>
      log.push(["click", p.x, p.y, button, count]),
    scroll: async (dy) => log.push(["scroll", dy]),
    press: async (text) => log.push(["press", text]),
    type: async (text) => log.push(["type", text]),
    launch: async (name) => log.push(["launch", name]),
  };
  const screen = {
    bounds: async () => bounds,
    cursor: async () => {
      state.reads++;
      return state.drift?.(state.pointer, state.reads) ?? state.pointer;
    },
  };
  return { log, state, driver, screen };
}
const runner = (d, options = {}) =>
  createRunner({
    driver: d.driver,
    screen: d.screen,
    platform: "linux",
    delay: async () => {},
    ...options,
  });
const input = (log) => log.filter(([kind]) => kind !== "move");

test("0–1000 maps onto the display bounds and clamps the far edge", async () => {
  const d = desk();
  await runner(d).act([
    { action: "click", x: 500, y: 500 },
    { action: "right_click", x: 1000, y: 1000 },
    { action: "double_click", x: 0, y: 0 },
  ]);
  assert.deepEqual(input(d.log), [
    ["click", 740, 450, "left", 1],
    ["click", 1379, 849, "right", 1],
    ["click", 100, 50, "left", 2],
  ]);
});

test("the whole batch is checked before any input", async () => {
  for (const bad of [
    { action: "copy_region", x: 1, y: 1, w: 10, h: 10 },
    { action: "record", seconds: 3 },
    { action: "press", text: "rm -rf" },
    { action: "explode" },
  ]) {
    const d = desk();
    await assert.rejects(
      runner(d).act([{ action: "click", x: 10, y: 10 }, bad]),
    );
    assert.deepEqual(d.log, []);
  }
});

test("a user moving the pointer pauses before the click", async () => {
  const d = desk();
  d.state.drift = (p, reads) => (reads > 2 ? { x: p.x + 40, y: p.y } : p);
  await assert.rejects(
    runner(d).act([{ action: "click", x: 500, y: 500 }]),
    /Paused · You took control/,
  );
  assert.deepEqual(input(d.log), []);
});

test("small jitter within the pointer tolerance is not a takeover", async () => {
  const d = desk();
  d.state.drift = (p) => ({ x: p.x + 3, y: p.y });
  // macOS clicks at the point it is given.
  await runner(d, { platform: "darwin" }).act([
    { action: "click", x: 500, y: 500 },
  ]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);
});

test("Linux clicks only with the pointer exactly on target", async () => {
  // The Linux drivers click at the pointer, so record where it really is.
  const at = (d) => {
    d.driver.click = async () =>
      d.log.push(["click", d.state.pointer.x, d.state.pointer.y]);
    return d;
  };
  // Nudged during the last look at the target, after any realignment.
  const late = at(desk());
  await assert.rejects(
    runner(late).act([{ action: "click", x: 500, y: 500 }], {
      verify: async (s, method) => {
        if (method === "click") late.state.pointer = { x: 743, y: 450 };
      },
    }),
    /moved off target/,
  );
  assert.deepEqual(input(late.log), []);

  // Nudged on the way, it is put back and checked again before the click.
  const early = at(desk());
  const checked = [];
  const move = early.driver.move;
  early.driver.move = async (p) => {
    await move(p);
    if (early.log.length === 1) early.state.pointer = { x: 743, y: 450 };
  };
  await runner(early).act([{ action: "click", x: 500, y: 500 }], {
    verify: async (s, method) => checked.push(method),
  });
  assert.deepEqual(early.log, [
    ["move", 740, 450],
    ["move", 740, 450],
    ["click", 740, 450],
  ]);
  assert.deepEqual(checked, ["move", "move", "click"]);
});

test("a positioned scroll stops on even a small nudge during the final target check", async () => {
  for (const platform of ["linux", "win32", "darwin"]) {
    const d = desk();
    await assert.rejects(
      runner(d, { platform }).act(
        [{ action: "scroll", x: 500, y: 500, dy: 300 }],
        {
          verify: async (_, method) => {
            if (method === "scroll") d.state.pointer = { x: 743, y: 450 };
          },
        },
      ),
      /moved off target/,
      platform,
    );
    assert.deepEqual(input(d.log), [], platform);
  }
});

test("typing on the keyboard pauses before any input", async () => {
  const d = desk({ typing: true });
  await assert.rejects(
    runner(d).act([{ action: "type", text: "hi" }]),
    /You took control/,
  );
  assert.deepEqual(d.log, []);
});

test("aborting stops at the next check", async () => {
  const d = desk();
  const control = new AbortController();
  d.driver.move = async (p) => {
    d.log.push(["move", p.x, p.y]);
    d.state.pointer = p;
    control.abort();
  };
  await assert.rejects(
    runner(d).act(
      [
        { action: "click", x: 500, y: 500 },
        { action: "type", text: "never" },
      ],
      { signal: control.signal },
    ),
    /Cancelled/,
  );
  assert.deepEqual(input(d.log), []);
});

test("aborting during a wait stops the batch", async () => {
  const d = desk();
  const control = new AbortController();
  const run = runner(d, { delay: async () => control.abort() });
  await assert.rejects(
    run.act([{ action: "wait" }, { action: "press", text: "enter" }], {
      signal: control.signal,
    }),
    /Cancelled/,
  );
  assert.deepEqual(d.log, []);
});

test("slow mode glides in 16 steps and pauses longer", async () => {
  const d = desk({ start: { x: 100, y: 50 } });
  const waits = [];
  await runner(d, { slow: true, delay: async (ms) => waits.push(ms) }).act([
    { action: "move", x: 1000, y: 1000 },
  ]);
  const moves = d.log.filter(([k]) => k === "move");
  assert.equal(moves.length, 16);
  assert.deepEqual(moves.at(-1), ["move", 1379, 849]);
  assert.equal(waits.filter((ms) => ms === 12).length, 16);
  assert.equal(waits.at(-1), 250);
});

test("typing is chunked on macOS and sent per character elsewhere", async () => {
  const text = "a".repeat(130);
  for (const [platform, sizes] of [
    ["linux", Array(130).fill(1)],
    ["darwin", [60, 60, 10]],
    ["win32", Array(130).fill(1)],
  ]) {
    const d = desk();
    d.driver.active = () => "editor";
    await runner(d, { platform }).act([{ action: "type", text }]);
    assert.deepEqual(
      d.log.map(([, t]) => t.length),
      sizes,
    );
  }
});

test("a click without a position stays where the pointer was", async () => {
  const d = desk({ start: { x: 740, y: 450 } });
  await runner(d).act([{ action: "click" }]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);
  // Like the desktop app, it clicks in place even off the primary display.
  const outside = desk({ start: { x: 5, y: 5 } });
  await runner(outside).act([{ action: "click" }]);
  assert.deepEqual(input(outside.log), [["click", 5, 5, "left", 1]]);
});

test("marks go to onMark and send no input", async () => {
  const d = desk();
  const marks = [];
  await runner(d, { onMark: (m) => marks.push(m) }).act([
    { action: "label", text: "Here", x: 10, y: 20 },
    { action: "box", x: 10, y: 20, w: 30, h: 40 },
  ]);
  assert.deepEqual(d.log, []);
  assert.deepEqual(
    marks.map((m) => m.action),
    ["label", "box"],
  );
  assert.equal(marks[0].text, "Here");
});

test("scroll, press and open reach the driver", async () => {
  const d = desk();
  const opened = [];
  await runner(d, { open: async (name) => opened.push(name) }).act([
    { action: "scroll", dy: 300 },
    { action: "press", text: "primary+l" },
    { action: "open", text: "browser" },
  ]);
  assert.deepEqual(d.log, [
    ["scroll", 300],
    ["press", "primary+l"],
  ]);
  assert.deepEqual(opened, ["browser"]);
});

test("one batch at a time", async () => {
  const d = desk();
  let release;
  const run = runner(d, {
    delay: () => new Promise((resolve) => (release = resolve)),
  });
  const first = run.act([{ action: "wait" }]);
  await assert.rejects(
    run.act([{ action: "press", text: "enter" }]),
    /Another action is pending/,
  );
  while (!release) await new Promise(setImmediate);
  release();
  await first;
  assert.deepEqual(d.log, []);
});

test("Windows retries a pointer that landed off target, then gives up", async () => {
  const d = desk();
  let misses = 1;
  d.state.drift = (p) => (p.x === 740 && misses-- > 0 ? { x: 742, y: 450 } : p);
  await runner(d, { platform: "win32" }).act([
    { action: "click", x: 500, y: 500 },
  ]);
  assert.deepEqual(input(d.log), [["click", 740, 450, "left", 1]]);

  const stuck = desk();
  // Windows keeps reporting the pointer two pixels away.
  stuck.state.drift = (p) => (p.x === 740 ? { x: 742, y: 450 } : p);
  await assert.rejects(
    runner(stuck, { platform: "win32" }).act([
      { action: "click", x: 500, y: 500 },
    ]),
    /moved off target/,
  );
  assert.deepEqual(input(stuck.log), []);
});

test("aborting while Windows rereads the pointer sends no click", async () => {
  const d = desk();
  let moves = 0,
    reading;
  const move = d.driver.move;
  d.driver.move = async (p) => {
    moves++;
    await move(p);
  };
  // The read just before the final align lands two pixels off.
  d.state.drift = (p, reads) => (reads === 5 ? { x: 742, y: 450 } : p);
  const read = d.screen.cursor;
  // The read after the corrective move stalls until the test aborts.
  d.screen.cursor = async () => {
    if (moves === 2 && !reading)
      await new Promise((resolve) => (reading = resolve));
    return read();
  };
  const controller = new AbortController();
  const run = runner(d, { platform: "win32" }).act(
    [{ action: "click", x: 500, y: 500 }],
    { signal: controller.signal },
  );
  while (!reading) await new Promise(setImmediate);
  controller.abort();
  reading();
  await assert.rejects(run, /Cancelled/);
  assert.equal(moves, 2);
  assert.deepEqual(input(d.log), []);
});

test("CLI cancellation reaches the running shortcut and stops the next step", async () => {
  const d = desk();
  const controller = new AbortController();
  d.driver.press = async (text, signal) => {
    controller.abort();
    signal?.throwIfAborted();
    d.log.push(["press", text]);
  };
  await assert.rejects(
    runner(d).act(
      [
        { action: "press", text: "enter" },
        { action: "type", text: "later" },
      ],
      { signal: controller.signal },
    ),
    /aborted|Cancelled/,
  );
  assert.deepEqual(d.log, []);
});

test("Windows typing stops at the first pause if focus changes, on cancel or on takeover", async () => {
  const controller = new AbortController();
  for (const [interrupt, error, signal] of [
    [(d) => (d.state.window = "other"), /target changed/],
    [() => controller.abort(), /Cancelled/, controller.signal],
    [(d) => (d.driver.typing = () => true), /You took control/],
  ]) {
    const d = desk();
    d.state.window = "editor";
    d.driver.active = () => d.state.window;
    let pauses = 0;
    const run = runner(d, {
      platform: "win32",
      delay: async (ms) => {
        if (ms === 15 && ++pauses === 1) interrupt(d);
      },
    });
    await assert.rejects(
      run.act([{ action: "type", text: "secret text" }], { signal }),
      error,
    );
    assert.deepEqual(d.log, [["type", "s"]]);
  }
});

test("Windows rechecks keyboard focus after the final asynchronous verification", async () => {
  for (const action of ["press", "type"]) {
    for (const next of [null, "other"]) {
      const d = desk();
      d.state.window = "editor";
      d.driver.active = () => d.state.window;
      const step = { action, text: action === "press" ? "enter" : "hello" };
      let verified = false;
      await assert.rejects(
        runner(d, { platform: "win32" }).act([step], {
          verify: async () => {
            verified = true;
            d.state.window = next;
          },
        }),
        /target changed/,
      );
      assert(verified);
      assert.deepEqual(d.log, []);
    }
  }
});

test("Windows opens allowlisted apps with the app's launcher", async () => {
  const opened = [];
  const open = createOpen({
    platform: "win32",
    openApp: async (name) => opened.push(name),
  });
  for (const name of windowsApps) await open(name);
  assert.deepEqual(opened, windowsApps);
  await assert.rejects(
    createOpen({ platform: "linux" })("edge"),
    /Unsupported app/,
  );
});

function fakeSpawn(calls) {
  return (file, args) => {
    calls.push([file, ...args]);
    const child = new EventEmitter();
    child.unref = () => {};
    setImmediate(() => child.emit("spawn"));
    return child;
  };
}

test("open uses fixed tables per platform without a shell", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-open-"));
  fs.mkdirSync(path.join(home, "Downloads"));
  const calls = [];
  const exec = async (file, args) => calls.push([file, ...args]);
  const run = fakeSpawn(calls);
  const launched = [];
  const driver = { launch: async (name) => launched.push(name) };

  await createOpen({ platform: "darwin", home, exec, run })("calculator");
  await createOpen({ platform: "darwin", home, exec, run })("downloads");
  await createOpen({ platform: "win32", home, exec, run })("notes");
  await createOpen({ platform: "win32", home, exec, run })("settings");
  await createOpen({ platform: "linux", home, exec, run })("downloads");
  await createOpen({ platform: "linux", home, exec, run, driver })("files");
  assert.deepEqual(calls, [
    ["/usr/bin/open", "-a", "Calculator"],
    ["/usr/bin/open", path.join(home, "Downloads")],
    ["notepad.exe"],
    ["explorer.exe", "ms-settings:"],
    ["xdg-open", path.join(home, "Downloads")],
  ]);
  assert.deepEqual(launched, ["files"]);
  await assert.rejects(
    createOpen({ platform: "linux", home, exec, run })("videos"),
    /Could not open the videos folder/,
  );
  await assert.rejects(
    createOpen({ platform: "darwin", home, exec, run })("toString"),
    /Unsupported app/,
  );
  fs.rmSync(home, { recursive: true });
});
