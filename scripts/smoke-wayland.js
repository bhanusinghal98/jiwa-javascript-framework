// Run each case in its own Electron process, including the two startup exits.
const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const [parent, scenario] = process.argv.slice(-2);
const dir = fs.mkdtempSync(path.join(parent, "wayland-"));
app.setPath("userData", dir);
app.getPreferredSystemLanguages = () => ["en-US"];
const prefs = path.join(dir, "preferences.json");
const saved = JSON.stringify({
  provider: "chatgpt",
  onboarded: true,
  autoListen: true,
});
fs.writeFileSync(prefs, saved);

// Simulate the session after Electron chooses the test display.
Object.assign(process.env, {
  OPENSKY_WAYLAND_LOCAL: "1",
  XDG_CURRENT_DESKTOP: "niri",
  NIRI_SOCKET: "synthetic",
});
delete process.env.SWAYSOCK;
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
if (scenario === "no-display") delete process.env.WAYLAND_DISPLAY;
else process.env.WAYLAND_DISPLAY = "synthetic";
if (scenario === "stale-hyprland")
  process.env.HYPRLAND_INSTANCE_SIGNATURE = "stale";

function forbidden(name) {
  console.error("Unexpected call to", name);
  app.exit(2);
}
const codex = require("../app/codex");
codex.Subscription = codex.Server = class {
  constructor() {
    forbidden("provider");
  }
};
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (name, fn) => {
  if (name === "startAtLogin") return forbidden(name);
  handle(name, name === "voice" ? () => forbidden("voice") : fn);
};
ipcMain.on("warm", () => forbidden("warm"));
require("../app/workflows").workflow = () => forbidden("workflow");
const desktop = require("../app/linux");
const { linux } = desktop;
desktop.linux = () =>
  linux(process.env, async (file, args) => {
    if (file !== "niri") return forbidden(file);
    return JSON.stringify(
      args.at(-1) === "outputs"
        ? { test: { name: "test", logical: {} } }
        : { id: 1, pid: process.pid + 1, is_focused: true },
    );
  });
require("../app/main");
app
  .whenReady()
  .then(async () => {
    for (let i = 0; i < 120; i++) {
      const bar = BrowserWindow.getAllWindows().find(
        (w) => w.webContents.getURL().endsWith("bar.html") && w.isVisible(),
      );
      if (bar) {
        const run = (js) => bar.webContents.executeJavaScript(js);
        if (await run("!!prefs?.wayland")) {
          assert.equal(scenario, "niri");
          assert(await run('$("gear").hidden && $("go").hidden'));
          assert(await run("!prefs.autoListen && !prefs.provider"));
          assert(await run('!("startAtLogin" in prefs)'));
          await run('input.value = "x"; input.oninput(); void 0');
          await run('sky.invoke("settings")');
          // Xvfb has no window manager to give the bar focus. Send commands
          // from its own webContents with the focus check satisfied.
          assert.equal(ipcMain.listenerCount("command"), 1);
          const [command] = ipcMain.listeners("command");
          const focused = bar.isFocused;
          bar.isFocused = () => true;
          try {
            for (const input of [
              'save workflow badge ["label hello"]',
              "run workflow badge",
              "Could you run workflow badge?",
              "list workflows",
              "delete workflow badge",
            ]) {
              await run('hint = ""; refresh()');
              await command({ sender: bar.webContents }, input);
              assert.equal(
                await run("input.placeholder"),
                "Try scroll, screenshot, open or label.",
              );
            }
          } finally {
            bar.isFocused = focused;
          }
          // A problem only offers OK, and no button name reaches voice or setup.
          for (const act of ["listen", "carry", "retry", "setup:voice"])
            await run(`sky.send("next", ${JSON.stringify(act)})`);
          await wait(100);
          assert.equal(await run("mode"), "idle");
          assert(
            !BrowserWindow.getAllWindows().some((w) =>
              w.webContents.getURL().endsWith("setup.html"),
            ),
          );
          assert(!fs.existsSync(path.join(dir, "workflows.json")));
          assert.equal(fs.readFileSync(prefs, "utf8"), saved);
          console.log("Local commands only");
          app.quit();
          return;
        }
      }
      await wait(25);
    }
    forbidden("startup timeout");
  })
  .catch((e) => forbidden(e.message));
