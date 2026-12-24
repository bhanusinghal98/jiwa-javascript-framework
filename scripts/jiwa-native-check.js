/* A single test click and plain text inside an isolated, disposable input.
   Never dispatch to the current app or fall back to an arbitrary target. */
const { app, BrowserWindow, screen } = require("electron");
const ffi = require("koffi"),
  assert = require("node:assert/strict");
const wait = require("node:timers/promises").setTimeout;
app.setPath(
  "userData",
  require("node:fs").mkdtempSync(
    require("node:path").join(require("node:os").tmpdir(), "jiwa-native-"),
  ),
);
setTimeout(() => app.exit(1), 10000).unref();
app
  .whenReady()
  .then(async () => {
    const driver = require("../app/native");
    const win = new BrowserWindow({
      width: 510,
      height: 245,
      frame: false,
      alwaysOnTop: true,
      show: false,
      webPreferences: {
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    });
    const id = win.getNativeWindowHandle().readBigUInt64LE();
    const lib = ffi.load("user32.dll");
    const at = lib.func("void *WindowFromPoint(int64_t)");
    const root = lib.func("void *GetAncestor(void *, unsigned int)");
    const held = lib.func("short GetAsyncKeyState(int)");
    const pos = () => screen.getCursorScreenPoint();
    const original = pos();
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          '<style>body{background:#101b31;color:white;font:17px Segoe UI;text-align:center;padding:20px}input{position:fixed;inset:30% 8%;width:84%;height:40%;text-align:center;font-size:26px}</style>Jiwa • Temporary input test<input id="probe" readonly>',
        ),
    );
    await win.webContents.executeJavaScript(
      "document.querySelector('input').readOnly=false",
    );
    win.show();
    win.focus();
    await wait(550);
    const box = win.getContentBounds();
    const target = {
      x: Math.floor(box.x + box.width / 2),
      y: Math.floor(box.y + box.height / 2),
    };
    const p = screen.dipToScreenPoint(target);
    function safe() {
      assert(win.isFocused(), "Test window lost focus");
      assert.equal(ffi.address(driver.active()), id);
      assert.equal(
        ffi.address(root(at((BigInt(p.y) << 32n) | BigInt(p.x >>> 0)), 2)),
        id,
      );
      for (const code of [1, 2, 4, 16, 17, 18, 91, 92])
        assert(held(code) >= 0, "User input detected");
    }
    const onPoint = () =>
      Math.hypot(pos().x - target.x, pos().y - target.y) < 2;
    safe();
    assert.deepEqual(original, pos());
    driver.move(p);
    try {
      await wait(90);
      safe();
      assert(onPoint());
      driver.click(p, "left", 1);
      await wait(110);
      assert(
        await win.webContents.executeJavaScript(
          "document.activeElement.id==='probe'",
        ),
      );
      safe();
      assert(onPoint());
      driver.type("JIWA42");
      await wait(150);
      assert.equal(
        await win.webContents.executeJavaScript(
          "document.getElementById('probe').value",
        ),
        "JIWA42",
      );
      console.log(
        "Native move, click, focus and Unicode input passed on own temporary test field.",
      );
    } finally {
      if (onPoint()) driver.move(screen.dipToScreenPoint(original));
    }
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
