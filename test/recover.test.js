const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const { compileFunction } = require("node:vm");
const { EventEmitter } = require("node:events");

// The real batch dispatcher and Guard, as in keyboard-approval.test.js, with
// the person's review level as a parameter.
function desktop(platform, reviewMode) {
  const state = { focus: "editor", frame: 1, keys: [], approvals: [], x: 500 };
  const driver = {
    typing: () => false,
    move() {},
    click() {
      state.focus = "editor";
      state.frame++;
    },
    press: (key) => state.keys.push([state.focus, key]),
    type: (text) => state.keys.push([state.focus, text]),
    ...(platform === "win32"
      ? { active: () => state.focus }
      : { keyboardTarget: async () => state.focus }),
  };
  const ipcMain = new EventEmitter();
  ipcMain.handle = () => {};
  const bounds = { x: 0, y: 0, width: 1000, height: 1000 };
  const mocks = {
    electron: {
      app: { requestSingleInstanceLock: () => false, quit() {}, on() {} },
      ipcMain,
      globalShortcut: { unregister() {} },
      screen: {
        getPrimaryDisplay: () => ({ bounds }),
        getCursorScreenPoint: () => ({ x: state.x, y: state.y ?? 500 }),
        dipToScreenPoint: (point) => point,
        dipToScreenRect: (_, rect) => rect,
      },
    },
    "./native": driver,
    "./linux": { linux: () => driver },
    "./updates": { Updates: class {} },
    "./controls/platform": {
      platformAccess: () => ({
        close() {},
        run: async (method, data) => state.access?.(method, data) ?? null,
      }),
    },
    "./controls/front": { frontApp: () => null },
    "./controls/review": {
      reviewing: () => false,
      patchMatches: (a, b) => a === b,
      async approve({ step }) {
        state.approvals.push(step.action);
        if (step.action !== "click") await state.onReview?.();
        return true;
      },
    },
    "node:timers/promises": { setTimeout: async () => {} },
  };
  const filename = require.resolve("../app/main");
  const load = createRequire(filename);
  // Skip native startup and replace only the display, timing and input.
  const boot = compileFunction(
    readFileSync(filename, "utf8") +
      `\nconfig = { reviewMode: ${JSON.stringify(reviewMode)} };
      bar = { isDestroyed: () => false, isFocused: () => false, webContents: { send() {} } };
      visibility = { park: () => false, restore() {} };
      guard.read = async () => {
        state.reads = (state.reads || 0) + 1;
        return String(state.frame);
      };
      guard.delay = async () => {};
      return {
        act,
        performDesktop,
        followUp: () => shortcuts.peek("thoda aur","auto"),
        smartMouse(value){config.smartMouse=value;},
        runBatch,
        localClick() {
          hub = { notify() {} };
          return act([{ action: "click" }], true);
        },
        cancel,
        stop: () => ipcMain.emit("stop", { sender: bar.webContents }),
        observe: (frame) => guard.observe(frame),
        actWithMovingScreen(steps) {
          guard.read = async () => String(state.frame++);
          return act(steps);
        },
      };`,
    ["require", "process", "state", "reviewMode"],
    { filename },
  );
  const api = boot(
    (name) => mocks[name] ?? load(name),
    { platform, env: {}, argv: [] },
    state,
    reviewMode,
  );
  return Object.assign(state, api, { driver, screen: mocks.electron.screen });
}

const type = { action: "type", text: "hello", effect: "none" };
const click = { action: "click", x: 500, y: 500, effect: "none" };

test("a lost window reports back to the model instead of pausing", async () => {
  const desk = desktop("win32", "matters");
  desk.focus = null;
  const result = await desk.act([type, { ...type, text: "more" }]);
  assert.match(result, /active window changed/);
  assert.match(result, /new screenshot/);
  assert.match(result, /Remaining actions were skipped/);
  assert.deepEqual(desk.keys, []);
});

test("a screen that moved before an unnamed click reports back without clicking", async () => {
  const desk = desktop("win32", "matters");
  let clicks = 0;
  desk.driver.click = () => clicks++;
  desk.guard = undefined;
  const result = await desk.actWithMovingScreen([click]);
  assert.match(result, /Nothing was clicked/);
  assert.equal(clicks, 0);
});

test("someone who reviews every action still gets the pause", async () => {
  const desk = desktop("win32", "all");
  desk.focus = null;
  await assert.rejects(desk.act([type]), /target changed/);
  assert.deepEqual(desk.keys, []);
});

test("hands-free never asks, even when the screen keeps moving", async () => {
  const desk = desktop("win32", "never");
  let clicks = 0;
  desk.driver.click = () => clicks++;
  for (let i = 0; i < 3; i++) {
    const result = await desk.actWithMovingScreen([click]);
    assert.match(result, /Nothing was clicked/);
  }
  assert.deepEqual(desk.approvals, []);
  assert.equal(clicks, 0);
});

test("a click that changed nothing twice is reported back unless clicks are reviewed", async () => {
  for (const mode of ["never", "matters", "clicks"]) {
    const desk = desktop("win32", mode);
    let clicks = 0;
    // The click lands but the screen stays the same.
    desk.driver.click = () => clicks++;
    await desk.act([click]);
    await desk.observe(String(desk.frame));
    const again = desk.act([click, type]);
    if (mode === "clicks") await assert.rejects(again, /no visible effect/);
    else {
      const result = await again;
      assert.match(result, /already tried/);
      assert.match(result, /Remaining actions were skipped/);
    }
    assert.equal(clicks, 1, mode);
    assert.deepEqual(desk.approvals, mode === "clicks" ? ["click"] : [], mode);
    assert.deepEqual(desk.keys, [], mode);
  }
});

test("hands-free sends a failed step back to the model to fix", async () => {
  const tab = { action: "press", text: "tab", effect: "none" };
  for (const mode of ["never", "matters"]) {
    const desk = desktop("win32", mode);
    desk.driver.press = () => {
      throw Error("Keyboard blocked");
    };
    const attempt = desk.act([tab, type]);
    if (mode === "never") {
      const result = await attempt;
      assert.match(result, /press step did not work: Keyboard blocked/);
      assert.match(result, /fix it another way/);
      assert.match(result, /Do not ask the user/);
      assert.match(result, /Remaining actions were skipped/);
    } else await assert.rejects(attempt, /Keyboard blocked/);
    assert.deepEqual(desk.approvals, [], mode);
    assert.deepEqual(desk.keys, [], mode);
  }
});

test("hands-free still stops when the person takes over", async () => {
  const desk = desktop("win32", "never");
  desk.driver.typing = () => true;
  await assert.rejects(desk.act([type]), /You took control/);
  assert.deepEqual(desk.keys, []);
});

function movingButton() {
  const desk = desktop("win32", "never");
  desk.snapshots = 0;
  desk.clicks = [];
  desk.window = "first";
  desk.position = 500;
  desk.access = (method, target) => {
    if (method === "snapshot") {
      desk.snapshots++;
      const button = {
        name: "Connect",
        role: "button",
        id: "connect",
        x: desk.position - 40,
        y: 480,
        width: 80,
        height: 40,
      };
      return {
        window: desk.window,
        controls: desk.duplicate
          ? [button, { ...button, id: "other", x: 300 }]
          : [button],
      };
    }
    if (method === "matches") {
      desk.onCheck?.();
      return (
        target.window === desk.window &&
        target.control.x === desk.position - 40 &&
        (!target.point || target.point.x === desk.position)
      );
    }
    return false;
  };
  desk.driver.move = (p) => {
    desk.x = p.x;
    desk.y = p.y;
  };
  desk.driver.click = (_, button) => {
    desk.clicks.push([desk.x, button]);
    desk.frame++;
  };
  return desk;
}
test("hands-free refreshes after layout shift and continues the batch at the matching control", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.position = 790;
  desk.frame = 2;
  await desk.act([
    { ...click, target: "Connect" },
    { action: "press", text: "tab" },
  ]);
  assert.deepEqual(desk.clicks, [[790, "left"]]);
  assert.deepEqual(desk.keys, [["editor", "tab"]]);
  assert.ok(desk.reads >= 3);
  assert.equal(desk.snapshots, 2);
  assert.deepEqual(desk.approvals, []);
});
test("if the button moves during mouse travel, only the new position gets a right click", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.onCheck = () => {
    desk.position = 780;
    desk.frame = 2;
  };
  await desk.act([{ ...click, action: "right_click", target: "Connect" }]);
  assert.deepEqual(desk.clicks, [[780, "right"]]);
  assert.equal(desk.snapshots, 2);
  assert.deepEqual(desk.approvals, []);
});
test("a replacement window, duplicate or constantly moving control goes back to the model without a click", async () => {
  for (const mode of ["window", "ambiguous", "moving"]) {
    const desk = movingButton();
    await desk.observe("1");
    desk.frame++;
    desk.position = 780;
    if (mode === "window") desk.window = "another";
    if (mode === "ambiguous") desk.duplicate = true;
    if (mode === "moving")
      desk.onCheck = () => {
        desk.position = 860;
      };
    const result = await desk.act([{ ...click, target: "Connect" }, type]);
    assert.match(result, /Nothing was clicked/);
    assert.match(result, /new screenshot/);
    assert.match(result, /Remaining actions were skipped/);
    assert.deepEqual(desk.clicks, []);
    assert.deepEqual(desk.keys, []);
    assert.deepEqual(desk.approvals, []);
    assert.equal(desk.snapshots, 2);
  }
});
test("a local pointer click follows the same control without an approval", async () => {
  const desk = movingButton();
  desk.onCheck = () => {
    desk.position = 720;
    desk.frame = 2;
  };
  await desk.localClick();
  assert.deepEqual(desk.clicks, [[720, "left"]]);
  assert.deepEqual(desk.approvals, []);
});
test("stop while reacquiring a control prevents the retry", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.frame++;
  const read = desk.access;
  desk.access = (method, data) => {
    desk.cancel();
    return read(method, data);
  };
  await assert.rejects(desk.act([{ ...click, target: "Connect" }]));
  assert.deepEqual(desk.clicks, []);
});
test("a blocked workflow step cannot be reported as completed", async () => {
  const desk = desktop("win32", "never");
  desk.driver.press = () => {
    throw Error("Keyboard blocked");
  };
  await assert.rejects(
    desk.runBatch(
      [{ action: "press", text: "tab" }, type],
      false,
      async (step) => step,
    ),
    /Keyboard blocked/,
  );
  assert.deepEqual(desk.keys, []);
});

test("an empty accessibility read while Connect loads gets one fresh read and one click", async () => {
  const desk = movingButton();
  await desk.observe("1");
  desk.position = 720;
  desk.frame++;
  const read = desk.access;
  let empty = true;
  desk.access = (method, data) => {
    if (method === "snapshot" && empty) {
      empty = false;
      return null;
    }
    return read(method, data);
  };
  await desk.act([{ ...click, target: "Connect" }]);
  assert.equal(empty, false);
  assert.deepEqual(desk.clicks, [[720, "left"]]);
});
test("a visually identical foreground replacement cannot receive the old click or keys", async () => {
  for (const step of [click, type]) {
    const desk = movingButton();
    await desk.observe("1");
    desk.focus = "different";
    await desk.act([step]);
    assert.deepEqual(desk.clicks, []);
    assert.deepEqual(desk.keys, []);
  }
});
test("Windows checks the focused control inside the same window between characters", async () => {
  const desk = desktop("win32", "never");
  desk.driver.focusedControl = () => (desk.keys.length ? 9n : 7n);
  const feedback = await desk.act([type, { action: "press", text: "enter" }]);
  assert.match(feedback, /typing stopped/);
  assert.deepEqual(desk.keys, [["editor", "h"]]);
});
test("a transient focus gap recovers only to the observed window", async () => {
  for (const actual of ["editor", "other"]) {
    const desk = desktop("win32", "never");
    await desk.observe("1");
    let reads = 0;
    desk.driver.active = () => (++reads === 1 ? null : actual);
    await desk.act([{ action: "press", text: "tab" }]);
    assert.equal(desk.keys.length, actual === "editor" ? 1 : 0);
  }
});

test("an uncertain native click cannot be resent after a failed acknowledgement", async () => {
  const desk = movingButton();
  await desk.observe("1");
  let clicks = 0;
  desk.driver.click = () => {
    clicks++;
    throw Error("No acknowledgement");
  };
  const result = await desk.act([click, type]);
  assert.match(result, /could not be confirmed/);
  await desk.observe("1");
  assert.match(await desk.act([click]), /already tried/);
  assert.equal(clicks, 1);
  assert.deepEqual(desk.keys, []);
});

test("smart pointer delivers one named click then returns to its starting point", async () => {
  const desk = movingButton();
  desk.position = 790;
  const moves = [];
  const move = desk.driver.move;
  desk.driver.move = (p) => {
    moves.push(p.x);
    move(p);
  };
  const result = await desk.performDesktop({
    kind: "target",
    gesture: "click",
    label: "connect",
  });
  assert.equal(result, "Done");
  assert.deepEqual(desk.clicks, [[790, "left"]]);
  assert.deepEqual(moves, [790, 500]);
  assert.equal(desk.x, 500);
});
test("smart pointer leaves manual movement, held buttons and user preferences alone", async () => {
  for (const mode of ["takeover", "drag", "off", "ambiguous", "stop"]) {
    const desk = movingButton();
    desk.position = 780;
    if (mode === "off") desk.smartMouse(false);
    if (mode === "drag") desk.driver.pressing = () => true;
    if (mode === "ambiguous") desk.duplicate = true;
    const click = desk.driver.click;
    desk.driver.click = (...args) => {
      click(...args);
      if (mode === "takeover") desk.x = 244;
      if (mode === "stop") desk.cancel();
    };
    const go = () =>
      desk.performDesktop({
        kind: "target",
        gesture: "right_click",
        label: "connect",
      });
    if (mode === "drag" || mode === "stop")
      await assert.rejects(go(), /control|Cancelled|abort/i);
    else await go();
    assert.deepEqual(
      desk.clicks,
      ["drag", "ambiguous"].includes(mode) ? [] : [[780, "right"]],
      mode,
    );
    assert.equal(
      desk.x,
      mode === "takeover"
        ? 244
        : ["drag", "ambiguous"].includes(mode)
          ? 500
          : 780,
      mode,
    );
  }
});

test("an empty first accessibility read during loading gets one fresh lookup before input", async () => {
  const desk = movingButton();
  const access = desk.access;
  let maps = 0;
  desk.access = (method, target) => {
    if (method === "snapshot" && ++maps === 1) return null;
    return access(method, target);
  };
  const result = await desk.performDesktop({
    kind: "target",
    label: "connect",
    gesture: "click",
  });
  assert.equal(result, "Done");
  assert.equal(maps, 2);
  assert.deepEqual(desk.clicks, [[500, "left"]]);
});

test("a parsed Connect request never advances on a spinner, only on a matching Disconnect control", async () => {
  for (const connected of [false, true]) {
    const desk = movingButton();
    const read = desk.access;
    desk.access = (method, target) => {
      const result = read(method, target);
      if (method === "snapshot" && connected && desk.clicks.length)
        result.controls[0].name = "Disconnect";
      return result;
    };
    const plan = require("../app/task-plan").planRequest(
      "click Connect then click Disconnect",
      "win32",
    );
    const reply = await desk.performDesktop(plan);
    assert.match(reply, connected ? /Stopped at 2\/2/ : /Stopped at 1\/2/);
    assert.equal(desk.clicks.length, connected ? 2 : 1);
  }
});
test("the dispatcher skips an already enabled switch without input", async () => {
  const desk = movingButton();
  const read = desk.access;
  desk.access = (method, target) => {
    const result = read(method, target);
    if (method === "snapshot")
      Object.assign(result.controls[0], {
        name: "Dark mode",
        role: "switch",
        selected: true,
      });
    return result;
  };
  const task = require("../app/task-plan").planRequest(
    "turn on dark mode",
    "win32",
  );
  assert.equal(await desk.performDesktop(task), "Already on.");
  assert.equal(desk.clicks.length, 0);
});
test("voice and typed routines use the same validated dispatcher", async () => {
  const desk = movingButton();
  await desk.performDesktop({
    kind: "studio",
    op: "remember",
    name: "project",
    text: "Jiwa",
  });
  assert.equal(
    await desk.performDesktop({
      kind: "studio",
      op: "recall",
      name: "project",
    }),
    "Jiwa",
  );
  await assert.rejects(
    desk.performDesktop({
      kind: "studio",
      op: "save",
      name: "work mode",
      text: "click send",
    }),
    /safe window/,
  );
  assert.equal(desk.clicks.length, 0);
});

test("a wheel action on a scaled display stays in the intended window and restores the pointer", async () => {
  const desk = desktop("win32", "never");
  const sent = [];
  desk.screen.screenToDipPoint = ({ x, y }) => ({
    x: Math.round(x / 1.5),
    y: Math.round(y / 1.5),
  });
  desk.screen.dipToScreenPoint = ({ x, y }) => ({
    x: Math.round(x * 1.5),
    y: Math.round(y * 1.5),
  });
  desk.driver.scrollPoint = () => ({ x: 601, y: 601 });
  desk.driver.pointerWindow = ({ x, y }) =>
    x === 602 && y === 602 ? "editor" : "other";
  desk.driver.move = ({ x, y }) => {
    desk.x = Math.floor(x / 1.5);
    desk.y = Math.floor(y / 1.5);
  };
  desk.driver.scroll = (dy) => sent.push([desk.x, desk.y, dy]);
  await desk.performDesktop({ kind: "scroll", dy: 600 });
  assert.deepEqual(sent, [[401, 401, 600]]);
  assert.deepEqual([desk.x, desk.y], [500, 500]);
});
test("a foreground change during scroll positioning cancels before wheel input", async () => {
  const desk = desktop("win32", "never");
  desk.screen.screenToDipPoint = (p) => p;
  let wheels = 0;
  desk.driver.scrollPoint = () => ({ x: 300, y: 500 });
  desk.driver.pointerWindow = () => desk.focus;
  desk.driver.move = ({ x, y }) => {
    desk.x = x;
    desk.y = y;
    desk.focus = "other";
  };
  desk.driver.scroll = () => wheels++;
  assert.match(
    await desk.performDesktop({ kind: "scroll", dy: 600 }),
    /target moved/i,
  );
  assert.notEqual(desk.followUp()?.action, "scroll");
  assert.equal(wheels, 0);
});

test("logical rounding is accepted only when the native wheel position is exact", async () => {
  for (const moved of [false, true]) {
    const desk = desktop("win32", "never");
    let native = { x: 500, y: 500 };
    let wheels = 0;
    desk.screen.screenToDipPoint = (p) => p;
    desk.driver.pointerPosition = () => native;
    desk.driver.scrollPoint = () => ({ x: 300, y: 500 });
    desk.driver.pointerWindow = () => "editor";
    desk.driver.move = ({ x, y }) => {
      native = { x: moved ? x + 1 : x, y };
      desk.x = x === 300 ? 301 : x;
      desk.y = y;
    };
    desk.driver.scroll = () => wheels++;
    const run = desk.performDesktop({ kind: "scroll", dy: 600 });
    if (moved) await assert.rejects(run, /took control/);
    else assert.equal(await run, "Done");
    assert.equal(wheels, moved ? 0 : 1);
    assert.equal(native.x, moved ? 301 : 500);
  }
});
