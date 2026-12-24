const { app, BrowserWindow, ipcMain } = require("electron");
const path = require("node:path"),
  fs = require("node:fs"),
  assert = require("node:assert/strict");
app.setPath(
  "userData",
  fs.mkdtempSync(path.join(require("node:os").tmpdir(), "jiwa-update-")),
);
setTimeout(() => app.exit(2), 15000).unref();
app
  .whenReady()
  .then(async () => {
    const w = new BrowserWindow({
      show: false,
      width: 920,
      height: 600,
      webPreferences: {
        preload: path.resolve("app/jiwa-preload.js"),
        sandbox: true,
        contextIsolation: true,
      },
    });
    const d = {
      packaged: true,
      version: "0.5.0",
      daily: true,
      analyticsSupported: true,
      analyticsEnabled: false,
      provider: "local",
      wake: "off",
      windows: true,
      smartMouse: true,
      spaceSupported: true,
      update: { phase: "idle" },
    };
    const calls = [];
    ipcMain.handle("jiwa:action", (_, op, data) => {
      calls.push([op, data]);
      if (op === "analytics") d.analyticsEnabled = data;
      if (op === "smartMouse") d.smartMouse = data;
      if (op === "routine") d.review = data ? "never" : "all";
      if (op === "chooseFile") d.taskFile = "test.png";
      if (op === "forgetFile") d.taskFile = null;
      if (op === "scan") d.update = { phase: "available", version: "0.6.0" };
      if (op === "install")
        d.update = { phase: "downloading", percent: 45, version: data };
      return d;
    });
    await w.loadFile(path.resolve("app/jiwa.html"));
    const run = (s) => w.webContents.executeJavaScript(s);
    for (const label of [
      "Check for updates",
      "Install & restart",
      "Downloading 45%",
    ]) {
      await new Promise((r) => setTimeout(r, 200));
      const result = await run(
        'document.querySelector("header #upgrade").getAttribute("aria-label")',
      );
      assert.equal(result, label);
      if (label === "Install & restart")
        assert.equal(
          await run(
            'getComputedStyle(document.querySelector("#upgrade")).backgroundColor',
          ),
          "rgb(255, 207, 84)",
        );
      if (label === "Downloading 45%")
        assert.ok(
          await run(
            'document.querySelector("#updateBar").value===45 && document.querySelector("#updateBar").offsetWidth>200 && document.querySelector("#upgrade").disabled',
          ),
        );
      console.log(result);
      await run('document.getElementById("upgrade").click()');
    }
    assert.deepEqual(calls.at(-1), ["install", "0.6.0"]);
    await run('document.querySelector("nav [data-tab=voice]").click()');
    assert.ok(
      await run(
        '!document.querySelector("#pointerCard").hidden && document.querySelector("#smartMouse").checked',
      ),
    );
    for (const enabled of [false, true]) {
      d.macBarShortcut = enabled;
      await run('document.querySelector("#smartMouse").click()');
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.deepEqual(calls.at(-1), ["smartMouse", enabled]);
      assert.equal(
        await run('document.querySelector("#smartMouse").checked'),
        enabled,
      );
      assert.match(
        await run('document.querySelector("#macBarHint").textContent'),
        enabled ? /shows or hides/ : /Input Sources/,
      );
    }
    console.log("Smart mouse and Mac shortcut status passed");
    await run('document.querySelector("nav [data-tab=models]").click()');
    for (const id of ["routine", "chooseFile", "forgetFile"]) {
      await run('document.getElementById("' + id + '").click()');
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(
        await run('document.querySelector("#routine").checked'),
        true,
      );
      assert.equal(
        await run('document.querySelector("#showFile").hidden'),
        id !== "chooseFile",
      );
      if (id === "chooseFile")
        assert.equal(
          await run('document.querySelector("#taskFile").textContent'),
          "test.png",
        );
    }
    console.log("Routine controls and selected file display passed");
    await run('document.querySelector("nav [data-tab=history]").click()');
    assert.ok(
      await run(
        '!document.querySelector("#analytics").checked && document.querySelector("#analytics").offsetWidth>0',
      ),
    );
    for (const enabled of [true, false]) {
      await run('document.querySelector("#analytics").click()');
      await new Promise((r) => setTimeout(r, 100));
      assert.deepEqual(calls.at(-1), ["analytics", enabled]);
      assert.equal(
        await run('document.querySelector("#analytics").checked'),
        enabled,
      );
    }
    assert.ok(
      await run(
        'document.querySelector("aside").scrollHeight <= document.querySelector("aside").clientHeight',
      ),
    );
    app.exit(0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
