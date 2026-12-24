// Windows integration check. Use an isolated Jiwa profile, no microphone,
// updates or external browser. Exercise the actual Electron shutdown path.
const { app, BrowserWindow, dialog, shell } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { setTimeout: wait } = require("node:timers/promises");

if (process.platform !== "win32") return app.exit(0);
const login = process.argv.includes("--login");
const quit = process.argv.includes("--quit-test");
const taskbarClose = process.argv.includes("--taskbar-close");
const checkBar = process.argv.includes("--bar-test");
let toggle;
if (checkBar) {
  // Do not take a shortcut away from a real instance already running.
  require("electron").globalShortcut.register = (keys, callback) => {
    if (keys === "Control+Space") toggle = callback;
    return true;
  };
}
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-window-test-"));
app.setPath("userData", profile);
fs.writeFileSync(
  path.join(profile, "preferences.json"),
  JSON.stringify({
    automaticUpdates: false,
    voice: checkBar,
    autoListen: false,
    spaceShortcuts: false,
    show: login ? "dock" : "both",
  }),
);
fs.writeFileSync(path.join(profile, "jiwa-sound.txt"), "off");
for (const key of Object.keys(process.env)) {
  if (/API_KEY|^OPENSKY_/.test(key)) delete process.env[key];
}
const fail = (err) => {
  console.error(err);
  app.exit(1);
};
dialog.showErrorBox = (title, text) => fail(title + " " + text);
app.setUserTasks = () => true;
shell.openExternal = async () => fail("Unexpected external browser launch");
const windows = () => BrowserWindow.getAllWindows();
const page = (win) => path.basename(win.webContents.getURL());
let requested = false,
  quitting = false;
app.on("will-quit", () => {
  quitting = true;
  console.log("will-quit, remaining windows", windows().length);
});
app.on("quit", () => {
  if (!quitting || !requested || windows().length) process.exitCode = 1;
  else console.log("Normal Jiwa shutdown verified");
});
setTimeout(
  () => fail("Jiwa failed to exit after closing the dashboard"),
  12000,
).unref();
require("../app/main");
(async () => {
  let dashboard;
  for (let i = 0; i < 100; i++) {
    dashboard = windows().find((win) => page(win) === "jiwa.html");
    if (
      dashboard &&
      !dashboard.webContents.isLoading() &&
      (dashboard.isVisible() || dashboard.isMinimized())
    )
      break;
    await wait(60);
  }
  assert.ok(dashboard, "Dashboard did not load");
  await wait(250);
  const checkWindows = () => {
    const names = windows().map((w) => page(w) || "(empty)");
    console.log("Jiwa windows", names);
    assert.equal(names.filter((n) => n === "jiwa.html").length, 1);
    assert.ok(
      names.every((n) =>
        ["jiwa.html", "pulse.html", "bar.html", "overlay.html"].includes(n),
      ),
      "An extra taskbar window was created",
    );
  };
  checkWindows();
  const floating = windows().find((win) => page(win) === "bar.html");
  if (login)
    assert.ok(!floating.isVisible(), "Background login must stay quiet");
  if (checkBar && !login)
    await require("./check-floating-bar")(dashboard, floating, toggle);
  if (checkBar && !login) {
    // Exercise the renderer without moving the user's mouse or clicking anything.
    const view = windows().find(
      (win) => page(win) === "overlay.html",
    ).webContents;
    const inspect = (code) => view.executeJavaScript(code);
    const reduce = await inspect(
      "matchMedia('(prefers-reduced-motion: reduce)').matches",
    );
    view.send("mark", {
      action: "pointer",
      path: [
        { x: 40, y: 40 },
        { x: 300, y: 100 },
      ],
      duration: 180,
    });
    await wait(80);
    assert.equal(
      await inspect("!!document.querySelector('.mark.pointer svg')"),
      !reduce,
    );
    view.send("clear");
    await wait(50);
    assert.equal(
      await inspect("document.querySelectorAll('.mark.pointer').length"),
      0,
    );
    console.log("Smart pointer preview and cleanup passed");
  }
  if (login) assert.ok(dashboard.isMinimized(), "Login must stay minimized");
  else {
    assert.ok(dashboard.isVisible());
    dashboard.minimize();
    await wait(200);
    assert.ok(dashboard.isMinimized());
  }
  dashboard.restore();
  await wait(220);
  assert.ok(dashboard.isVisible() && !dashboard.isMinimized());
  if (login)
    assert.ok(floating.isVisible(), "First restore must reveal the bar");
  if (taskbarClose) {
    const bar = windows().find((w) => page(w) === "bar.html");
    const settings = (code) => bar.webContents.executeJavaScript(code);
    for (const mode of ["bar", "dock", "both"]) {
      await settings('sky.invoke("set","show",' + JSON.stringify(mode) + ")");
      assert.equal(
        await settings('sky.invoke("settings").then(s=>s.show)'),
        mode,
      );
      checkWindows();
    }
    // Reopening Jiwa uses the existing window.
    dashboard.minimize();
    await wait(180);
    app.emit("second-instance", {}, [], "", { waylandOnly: false });
    await wait(200);
    assert.ok(!dashboard.isMinimized() && dashboard.isVisible());
  }
  checkWindows();
  requested = true;
  if (taskbarClose) {
    dashboard.minimize();
    await wait(180);
    const post = require("koffi")
      .load("user32.dll")
      .func("int PostMessageW(uintptr_t, uint32_t, uintptr_t, intptr_t)");
    // A native close request on the minimized test dashboard only.
    const h = dashboard.getNativeWindowHandle().readBigUInt64LE();
    assert.ok(post(h, 0x112, 0xf060, 0));
  } else if (quit) {
    dashboard.minimize();
    await wait(120);
    app.quit();
  } else dashboard.close();
})().catch(fail);
