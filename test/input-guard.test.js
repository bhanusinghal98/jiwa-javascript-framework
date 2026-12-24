const test = require("node:test");
const assert = require("node:assert/strict");
const {
  displayMoved,
  pointerMode,
  movedDuringAction,
  watchMovement,
  watchSettling,
  alignWindowsPointer,
  windowsTyping,
  filterIdleKeyState,
  typeWindowsText,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("../app/input-guard");

const point = (x, y = 0) => ({ x, y });
test("stale Windows state never masks fresh typing, stop, mouse or modifier keys", () => {
  const down = new Set([65]);
  let idle = 132000;
  const held = filterIdleKeyState(
    (k) => (down.has(k) ? -32768 : 0),
    () => idle,
  );
  assert.equal(windowsTyping(held), false);
  for (const key of [1, 8, 13, 16, 17, 18, 27, 46, 91, 92, 160, 165]) {
    down.add(key);
    assert.equal(held(key), -32768);
    down.delete(key);
  }
  for (const current of [0, 1, 1999, 0xffffffff, undefined]) {
    idle = current;
    assert.equal(windowsTyping(held), true);
  }
});

test("latched media play/pause does not block commands or mask a real takeover", async () => {
  const down = new Set([0xb3]);
  const held = (key) => (down.has(key) ? -32768 : 0);
  const options = {
    signal: new AbortController().signal,
    interrupted: () => false,
  };
  assert.equal(windowsTyping(held), false);
  await waitForEnterRelease(held, options);
  await waitForApprovalRelease(held, options);
  for (const key of [27, 65, 0xa2, 0xdb]) {
    down.add(key);
    assert.equal(windowsTyping(held), true);
    await assert.rejects(
      waitForEnterRelease(held, options),
      /You took control/,
    );
    down.delete(key);
  }
});

test("Windows gamepad state cannot masquerade as typing or mask real keys", () => {
  const held = new Set();
  const state = (vk) => (held.has(vk) ? -32768 : 0);
  for (let vk = 0xc3; vk <= 0xda; vk++) held.add(vk);
  assert.equal(windowsTyping(state), false);
  for (const key of [8, 13, 16, 27, 65, 0xc0, 0xdb, 0xde]) {
    held.add(key);
    assert.equal(windowsTyping(state), true);
    held.delete(key);
  }
  assert.equal(
    windowsTyping(() => 1),
    false,
  );
});

test("Windows types one Unicode code point per turn with a fresh check", async () => {
  const text = "hello 123\n你好🌐!";
  const events = [];
  await typeWindowsText(
    text,
    { active: () => 1n, type: (value) => events.push(value) },
    () => events.push("check"),
    (ms) => events.push(ms),
    1n,
  );
  assert.deepEqual(
    events,
    [...text].flatMap((c) => ["check", c, 15]),
  );
});

test("Stop or takeover during a Windows typing pause prevents further input", async () => {
  for (const reason of ["Cancelled", "You took control"]) {
    const typed = [];
    const driver = { active: () => 1n, type: (value) => typed.push(value) };
    let stopped = false;
    const check = async () => {
      if (stopped) throw Error(reason);
    };
    await assert.rejects(
      typeWindowsText(
        "abc",
        driver,
        check,
        async () => {
          await Promise.resolve();
          stopped = true;
        },
        1n,
      ),
      { message: reason },
    );
    assert.deepEqual(typed, ["a"]);
  }
});

test("Windows never sends the rest of a string to another window", async () => {
  for (const next of [2n, null]) {
    const typed = [];
    let active = 1n;
    const driver = { active: () => active, type: (value) => typed.push(value) };
    await assert.rejects(
      typeWindowsText(
        "abc",
        driver,
        () => {},
        () => {
          active = next;
        },
        1n,
      ),
      /target changed/,
    );
    assert.deepEqual(typed, ["a"]);
  }
  for (const target of [null, undefined, 1n]) {
    const driver = { active: () => 2n, type: assert.fail };
    await assert.rejects(
      typeWindowsText("abc", driver, () => {}, assert.fail, target),
      /target changed/,
    );
  }
});

function keySamples(waitForRelease, samples, { interruptAt, stopAt } = {}) {
  const controller = new AbortController();
  let index = 0,
    elapsed = 0;
  const held = (key) =>
    samples[Math.min(index, samples.length - 1)].includes(key) ? -32768 : 0;
  return {
    held,
    elapsed: () => elapsed,
    run: () =>
      waitForRelease(held, {
        signal: controller.signal,
        interrupted: () => index === interruptAt,
        now: () => elapsed,
        delay: async (ms) => {
          elapsed += ms;
          if (++index === stopAt) controller.abort();
        },
      }),
  };
}

const approvalKeys = (samples, options) =>
  keySamples(waitForApprovalRelease, samples, options);
const enterKeys = (samples, options) =>
  keySamples(waitForEnterRelease, samples, options);

test("Windows waits for the approval keys to lift before allowing input", async () => {
  const chord = [13, 16, 17, 0xa0, 0xa3];
  const keys = approvalKeys([...Array(12).fill(chord), [17, 0xa3], []]);
  assert(windowsTyping(keys.held));
  await keys.run();
  assert(keys.elapsed() > 85);
  assert(!windowsTyping(keys.held));
  const released = approvalKeys([[]]);
  await released.run();
  assert.equal(released.elapsed(), 0);
});

test("Windows rejects other input, a fresh modifier or re-pressed Enter during approval", async () => {
  for (const key of [1, 2, 4, 5, 6, 13, 18, 27, 65, 0xa1, 0xa3]) {
    const keys = approvalKeys([[13, 16, 17], [16, 17], [16, 17, key], []]);
    await assert.rejects(keys.run(), /You took control/);
  }
  const changed = approvalKeys([[16], [16], []], { interruptAt: 1 });
  await assert.rejects(changed.run(), /You took control/);
});

test("Windows fails closed on a stuck approval shortcut or Stop", async () => {
  const stuck = approvalKeys([[13, 16, 17]]);
  await assert.rejects(stuck.run(), /You took control/);
  assert.equal(stuck.elapsed(), 600);
  const stopped = approvalKeys([[13], []], { stopAt: 1 });
  await assert.rejects(stopped.run(), { name: "AbortError" });
});

test("Windows waits for the submitting Enter to lift alone", async () => {
  const keys = enterKeys([[13], [13], [13], []]);
  await keys.run();
  assert(keys.elapsed() > 0);
  const released = enterKeys([[]]);
  await released.run();
  assert.equal(released.elapsed(), 0);
});

test("Windows pauses typed commands on another key, focus change, pointer input, Stop or a stuck Enter", async () => {
  for (const key of [1, 2, 4, 5, 6, 16, 17, 18, 27, 65]) {
    const keys = enterKeys([[13], [13, key], []]);
    await assert.rejects(keys.run(), /You took control/);
  }
  const focus = enterKeys([[13], [13], []], { interruptAt: 2 });
  await assert.rejects(focus.run(), /You took control/);
  const stopped = enterKeys([[13], [13], []], { stopAt: 1 });
  await assert.rejects(stopped.run(), { name: "AbortError" });
  const stuck = enterKeys([[13]]);
  await assert.rejects(stuck.run(), /You took control/);
  assert.equal(stuck.elapsed(), 600);
});

test("pointer modes have bounded defaults even with malformed preferences", () => {
  for (const mode of [
    null,
    undefined,
    "",
    "off",
    "constructor",
    ["controller"],
    999,
  ]) {
    assert.equal(pointerMode(mode, "win32"), "standard");
    assert.equal(pointerMode(mode, "darwin"), "sensitive");
    assert.equal(pointerMode(mode, "linux"), "sensitive");
  }
  assert.equal(pointerMode("controller", "win32"), "controller");
});

test("action drift is relative to the target, including diagonal movement", () => {
  for (const [mode, limit] of [
    ["sensitive", 5],
    ["standard", 10],
    ["controller", 16],
  ]) {
    const target = point(-20, 80);
    for (let x = 0; x <= limit; x++)
      assert.equal(movedDuringAction(mode, target, point(x - 20, 80)), false);
    assert.equal(movedDuringAction(mode, target, point(limit - 20, 81)), true);
    assert.equal(movedDuringAction(mode, target, point(-20, 79 - limit)), true);
  }
});

test("standard tolerates seven pixels of stick drift, sensitive keeps the old thresholds", () => {
  for (const [mode, limit] of [
    ["standard", 10],
    ["sensitive", 6],
  ]) {
    const moved = watchMovement(mode);
    for (let i = 0; i <= limit; i++)
      assert.equal(moved(point(i), 45 * i), false);
    assert.equal(moved(point(limit + 1), 45 * (limit + 1)), true);
    assert.equal(watchMovement(mode)(point(300), 0), false);
  }
});

test("Controller tolerates slow drift while waiting but stops at the outer limit", () => {
  const moved = watchMovement("controller");
  for (let i = 0; i <= 64; i++) assert.equal(moved(point(i), 45 * i), false);
  assert.equal(moved(point(65), 45 * 65), true);
});

test("Controller still catches deliberate jumps and sustained movement", () => {
  const jump = watchMovement("controller");
  jump(point(0), 0);
  assert.equal(jump(point(17), 10000), true);

  const sustained = watchMovement("controller");
  sustained(point(0), 0);
  assert.equal(sustained(point(8), 45), false);
  assert.equal(sustained(point(16), 90), false);
  assert.equal(sustained(point(24), 135), true);

  const stalled = watchMovement("controller");
  stalled(point(0), 0);
  assert.equal(stalled(point(16), 10000), false);
  assert.equal(stalled(point(20), 10045), true);
});

test("a hand leaving a just-clicked button is followed, then movement pauses again", () => {
  let now = 0;
  const moved = watchSettling("sensitive", 2000, () => now);
  assert.equal(moved(point(0)), false);
  // The hand drifts off the button while the model is still thinking.
  now = 300;
  assert.equal(moved(point(10)), false);
  now = 320;
  assert.equal(moved(point(19, 2)), false);
  assert.equal(moved(point(200)), true);
  // Once it has had time to rest, moving the mouse is taking over again.
  now = 2100;
  assert.equal(moved(point(22, 2)), false);
  assert.equal(moved(point(42, 2)), true);
});

test("without a click to settle, the first movement still pauses", () => {
  let now = 5000;
  const moved = watchSettling("sensitive", 0, () => now);
  assert.equal(moved(point(0)), false);
  now = 5045;
  assert.equal(moved(point(20)), true);
});

test("Windows realigns tolerated drift in physical coordinates and fails closed on a miss", () => {
  const target = point(-500, 300);
  const screen = {
    dipToScreenPoint: ({ x, y }) => point(x * 2, y * 2),
    getCursorScreenPoint: () => target,
  };
  const moves = [];
  const move = (p) => moves.push(p);
  alignWindowsPointer(target, { ...target }, screen, move);
  assert.deepEqual(moves, []);
  alignWindowsPointer(target, point(-494, 300), screen, move);
  assert.deepEqual(moves, [point(-1000, 600)]);
  screen.getCursorScreenPoint = () => point(-493, 300);
  assert.throws(
    () => alignWindowsPointer(target, point(-494, 300), screen, move),
    /off target/,
  );
});

test("Windows retries transient stick drift once and requires an exact final cursor position", () => {
  const target = point(-500, 300);
  for (const [mode, offset, finalOffset, attempts, ok] of [
    ["controller", 1, 0, 2, true],
    ["controller", 16, 0, 2, true],
    ["controller", 16, 1, 2, false],
    ["controller", 17, 0, 1, false],
    ["standard", 10, 0, 2, true],
    ["standard", 11, 0, 1, false],
    ["sensitive", 6, 0, 1, false],
  ]) {
    const moves = [];
    const screen = {
      dipToScreenPoint: ({ x, y }) => point(2 * x, 2 * y),
      getCursorScreenPoint: () =>
        point(target.x + (moves.length === 1 ? offset : finalOffset), target.y),
    };
    const click = () =>
      alignWindowsPointer(
        target,
        point(-499, 300),
        screen,
        (p) => moves.push(p),
        mode,
      );
    if (ok) assert.doesNotThrow(click);
    else assert.throws(click, /off target/);
    assert.deepEqual(moves, Array(attempts).fill(point(-1000, 600)));
  }
});

test("a work-area-only display change does not stop a request", () => {
  // macOS changes the work area when a window is minimized into the Dock.
  assert.equal(displayMoved(["workArea"]), false);
  assert.equal(displayMoved(["bounds"]), true);
  assert.equal(displayMoved(["workArea", "scaleFactor"]), true);
  assert.equal(displayMoved(["rotation"]), true);
  // display-removed and display-added report no metrics.
  assert.equal(displayMoved(undefined), true);
  assert.equal(displayMoved([]), true);
});
