const test = require("node:test");
const assert = require("node:assert/strict");
const { checkOpened, expects } = require("../app/open-check");
const { sharesControls } = require("../app/providers");
const { instructions } = require("../app/realtime");
const { Listener } = require("../app/wake");

// A fake clock: each sleep moves time forward, so no test waits for real.
function clock() {
  let t = 0;
  return {
    now: () => t,
    sleep: async (ms) => {
      t += ms;
    },
  };
}
// Returns each app in turn, then keeps returning the last one.
const sequence = (...apps) => {
  let i = 0;
  return () => apps[Math.min(i++, apps.length - 1)];
};
const win = (id) => ({ id, name: id.replace(/\.exe$/i, "") });

test("the requested app in front is a success", async () => {
  const result = await checkOpened("notepad", {
    platform: "win32",
    front: sequence(win("chrome.exe"), win("Notepad.exe")),
    before: win("chrome.exe"),
    ...clock(),
  });
  assert.deepEqual(result, { ok: true });
});

test("another app in front is reported by name", async () => {
  const result = await checkOpened("notepad", {
    platform: "win32",
    front: sequence(win("CalculatorApp.exe")),
    before: win("chrome.exe"),
    ...clock(),
  });
  assert.deepEqual(result, { ok: false, found: "CalculatorApp" });
});

test("a slow app is not called wrong while the old app is still in front", async () => {
  const result = await checkOpened("word", {
    platform: "win32",
    front: sequence(win("chrome.exe")),
    before: win("chrome.exe"),
    ...clock(),
  });
  assert.equal(result, null);
});

test("Jiwa itself, shared hosts and unknown fronts are not answers", async () => {
  for (const front of [
    win("Jiwa.exe"),
    win("ApplicationFrameHost.exe"),
    win("explorer.exe"),
    null,
  ]) {
    const result = await checkOpened("chrome", {
      platform: "win32",
      front: sequence(front),
      self: ["Jiwa.exe"],
      ...clock(),
    });
    assert.equal(result, null, front?.id);
  }
});

test("apps without a known identity are not checked", async () => {
  assert.equal(expects("browser", "win32"), null);
  assert.equal(expects("anything", "linux"), null);
  let looked = false;
  const result = await checkOpened("browser", {
    platform: "win32",
    front: () => ((looked = true), win("msedge.exe")),
    ...clock(),
  });
  assert.equal(result, null);
  assert.equal(looked, false);
});

test("macOS compares bundle identifiers without case", async () => {
  const result = await checkOpened("notes", {
    platform: "darwin",
    front: sequence({ id: "com.apple.Notes", name: "Notes" }),
    ...clock(),
  });
  assert.deepEqual(result, { ok: true });
});

test("a cancelled check stops at once", async () => {
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(
    checkOpened("notepad", {
      platform: "win32",
      front: sequence(win("chrome.exe")),
      signal: controller.signal,
      ...clock(),
    }),
  );
});

test("button names require opt-in and existing opt-outs are preserved", () => {
  assert.equal(sharesControls({}, "gemini"), false);
  assert.equal(sharesControls({ shareControls: false }, "gemini"), false);
  assert.equal(
    sharesControls(
      { shareControls: false, shareControlsChosen: true },
      "gemini",
    ),
    false,
  );
  assert.equal(
    sharesControls(
      { shareControls: true, shareControlsChosen: true },
      "openai",
    ),
    true,
  );
});

test("a custom server needs a yes, and MiniCPM never gets names", () => {
  assert.equal(sharesControls({}, "custom"), false);
  assert.equal(sharesControls({ shareControls: true }, "custom"), true);
  assert.equal(sharesControls({ shareControls: true }, "minicpm"), false);
});

test("the AI is told to open only what was asked for", () => {
  assert.match(
    instructions,
    /Open only the app, site or window the user named/,
  );
  assert.match(instructions, /switch to it instead of opening a second copy/);
});

test("an unsure wake phrase never runs, but stop still stops", () => {
  const s = new Listener();
  assert.equal(s.doubt("Hey Jiwa, open Notepad"), "open notepad");
  assert.equal(s.doubt("stop"), "stop");
  assert.equal(s.doubt("ruko"), "stop");
  // Without the wake words, or without a command, it is only noise.
  assert.equal(s.doubt("open notepad"), undefined);
  assert.equal(s.doubt("hey jiwa"), undefined);
  // Doubting never wakes the listener.
  assert.equal(s.until, 0);
});
