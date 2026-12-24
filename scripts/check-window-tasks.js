const { app, BrowserWindow, screen, dialog } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const assert = require("node:assert/strict");
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-window-test-"));
app.setPath("userData", tmp);
app.on("window-all-closed", () => {});
setTimeout(() => app.exit(2), 18000).unref();
app
  .whenReady()
  .then(async () => {
    const w = new BrowserWindow({
      width: 650,
      height: 450,
      title: "Jiwa test window",
      webPreferences: { sandbox: true },
    });
    await w.loadURL(
      "data:text/html,<title>Jiwa window test</title><h1>Test attachment</h1><input type=file>",
    );
    const lib = require("koffi").load("user32.dll");
    const owner = lib.func(
      "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
    );
    const front = require("../app/controls/front");
    const inspect = front.windows();
    // Chromium can put the picker in a helper process. Its root owner
    // must still be our test window, including when simulating a browser.
    const ancestor = lib.func("void *GetAncestor(void *, uint32_t)");
    front.windows = () => (h) => {
      const pid = [0];
      if (
        !h ||
        !owner(ancestor(h, 3), pid) ||
        pid[0] !== process.pid ||
        inspect(h)?.id.toLowerCase() !== "electron.exe"
      )
        return null;
      return { id: "chrome.exe" };
    };
    const { planWindow } = require("../app/window-control");
    const { windowsChooser, TaskFiles } = require("../app/task-files");
    const area = screen.dipToScreenRect(
      null,
      screen.getPrimaryDisplay().workArea,
    );
    const run = (op) => planWindow("chrome", op, area)(async () => {});
    await wait(500);
    for (const op of [
      "minimize_window",
      "restore_window",
      "maximize_window",
      "snap_left",
      "snap_right",
    ])
      console.log(await run(op));
    const files = new TaskFiles(() => tmp),
      signal = new AbortController().signal;
    const png = (await w.webContents.capturePage()).toDataURL();
    await files.save(png, "desktop", signal);
    const file = await files.verified(files.current);
    const selected = dialog.showOpenDialog(w, {
      defaultPath: tmp,
      properties: ["openFile"],
      title: "Jiwa test picker",
    });
    await wait(1600);
    await windowsChooser()(file, signal);
    assert.deepEqual((await selected).filePaths, [file]);
    console.log("PNG selection verified in native file dialog");
    const page = (script) => w.webContents.executeJavaScript(script, true);
    w.focus();
    await wait(300);
    await page('document.querySelector("input").showPicker()');
    let attach;
    for (let i = 0; i < 30; i++) {
      await wait(150);
      try {
        attach = windowsChooser();
        break;
      } catch (error) {
        if (i === 29) throw error;
      }
    }
    await wait(900);
    await attach(file, signal);
    for (
      let i = 0;
      i < 20 && !(await page('document.querySelector("input").files.length'));
      i++
    )
      await wait(100);
    assert.equal(
      await page('document.querySelector("input").files[0]?.name'),
      path.basename(file),
    );
    console.log("Offline browser attachment verified");
    console.log(await run("close_window"));
    assert.ok(w.isDestroyed());
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
