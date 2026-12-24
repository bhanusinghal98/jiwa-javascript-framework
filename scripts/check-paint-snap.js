// Start a separate blank Paint window. Never move or close an existing one.
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { screen } = require("electron");
const { Desktop } = require("../app/desktop-state");
const { openWindowsApp } = require("../app/windows-apps");
const driver = require("../app/native");
const user = require("koffi").load("user32.dll");
const close = user.func(
  "int PostMessageW(void *, uint32_t, uintptr_t, intptr_t)",
);
const bounds = user.func("int GetWindowRect(void *, void *)");
const title = user.func("int GetWindowTextW(void *, void *, int)");
module.exports = async function testPaint(execute) {
  const desktop = new Desktop();
  const original = new Set((await desktop.fresh()).map((w) => w.id));
  await openWindowsApp("paint");
  const identify = require("../app/controls/front").windows();
  function fresh(h = driver.active()) {
    if (
      !h ||
      original.has(String(h)) ||
      identify(h)?.id.toLowerCase() !== "mspaint.exe"
    )
      return;
    const b = Buffer.alloc(512);
    if (
      /^(?:Untitled - )?Paint$/i.test(
        b.toString("utf16le", 0, 2 * title(h, b, 256)),
      )
    )
      return h;
  }
  for (let i = 0; i < 70 && !fresh(); i++) await wait(100);
  await wait(600);
  const handle = fresh();
  assert.ok(
    handle,
    "No separate blank foreground Paint window; no actions sent",
  );
  const check = () =>
    assert.equal(fresh(), handle, "Only operate on the test window");
  const read = () => {
    const b = Buffer.alloc(16);
    assert.ok(bounds(handle, b));
    const x = b.readInt32LE(0),
      y = b.readInt32LE(4);
    return { x, y, width: b.readInt32LE(8) - x, height: b.readInt32LE(12) - y };
  };
  try {
    const display = screen.getDisplayMatching(
      screen.screenToDipRect(null, read()),
    );
    const area = screen.dipToScreenRect(null, display.workArea);
    console.log("Work area", area);
    for (const [phase, phrase] of [
      ["left", "bhai, is window ko utha karke left side mein laga do"],
      ["right", "Paint ko right side mein laga do"],
    ]) {
      check();
      console.time(phase);
      try {
        await execute(phase, phrase, check);
      } finally {
        console.timeEnd(phase);
        console.log("Measured", read());
      }
      check();
      const r = read();
      assert.ok(
        Math.abs(r.y - area.y) <= 20 && Math.abs(r.height - area.height) <= 20,
      );
      assert.ok(r.width >= area.width / 2 - 20 && r.width < area.width * 0.75);
      assert.ok(
        phase === "left"
          ? Math.abs(r.x - area.x) <= 20
          : Math.abs(r.x + r.width - area.x - area.width) <= 20,
      );
    }
  } finally {
    if (fresh(handle) === handle) close(handle, 16, 0, 0);
  }
};
