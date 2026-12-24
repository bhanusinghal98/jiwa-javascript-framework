// Called through check-gemini-pause.js --editor. The microphone, screenshots
// and model are synthetic. The editor and its saved text are real.
const fs = require("node:fs");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
module.exports = (dir) => {
  const { Desktop } = require("../app/desktop-state");
  const desktop = new Desktop();
  const apps = require("../app/windows-apps");
  const launch = apps.openWindowsApp;
  const driver = require("../app/native");
  const user = require("koffi").load("user32.dll");
  const title = user.func("int GetWindowTextW(void *, void *, int)");
  const close = user.func(
    "int PostMessageW(void *, uint32_t, uintptr_t, intptr_t)",
  );
  const filename = path.basename(dir) + "-Test.txt";
  const file = path.join(dir, filename);
  const profile = path.join(dir, "CodeTest");
  const text = "Jiwa Task 42";
  fs.writeFileSync(file, "");
  fs.mkdirSync(path.join(profile, "User"), { recursive: true });
  fs.writeFileSync(
    path.join(profile, "User", "settings.json"),
    JSON.stringify({
      "files.autoSave": "afterDelay",
      "files.autoSaveDelay": 300,
      "telemetry.telemetryLevel": "off",
      "workbench.startupEditor": "none",
      "update.mode": "none",
      "extensions.autoCheckUpdates": false,
      "editor.accessibilitySupport": "on",
    }),
  );
  apps.openWindowsApp = async (name) => {
    assert.equal(name, "vscode");
    return launch(name, {
      run: (exe, args, options) =>
        spawn(
          exe,
          [
            ...args,
            "--user-data-dir",
            profile,
            "--extensions-dir",
            path.join(dir, "extensions"),
            "--disable-extensions",
            "--new-window",
            "--skip-welcome",
            file,
          ],
          options,
        ),
    });
  };
  function ownsFocus() {
    const buffer = Buffer.alloc(1024);
    const window = driver.active();
    return (
      require("../app/controls/front").frontApp()?.id?.toLowerCase() ===
        "code.exe" &&
      buffer
        .toString("utf16le", 0, 2 * title(window, buffer, 512))
        .includes(filename)
    );
  }
  const type = driver.type;
  driver.type = (character) => {
    assert.ok(ownsFocus(), "Only the unique test document may receive input");
    type(character);
  };
  driver.click = driver.key = () => {
    throw Error("Unexpected extra input");
  };
  return async (client, requests) => {
    assert.equal(
      await desktop.findApp("vscode"),
      null,
      "Close the test setup if VS Code is already in use",
    );
    const call = (id, steps) =>
      client.receive({ calls: [{ id, name: "desktop", args: { steps } }] });
    console.log("Waiting for isolated editor", filename);
    await client.receive({ spoken: true, transcript: "VS Code kholo" });
    await client.receive({
      spoken: true,
      transcript: " aur uske andar test file mein " + text + " likho",
    });
    assert.equal(requests.length, 0);
    await call("launch", [
      { action: "open", text: "VSCode.exe" },
      { action: "type", text: "premature" },
    ]);
    assert.deepEqual(requests, [[{ action: "open", text: "vscode" }]]);
    for (let i = 0; i < 100 && !ownsFocus(); i++) await wait(100);
    assert.ok(ownsFocus(), "Test editor must have focus");
    try {
      assert.match(client.turn?.remaining || "", /Jiwa Task 42/);
      await client.receive({ done: true });
      await wait(1000);
      await call("write", [{ action: "type", text }]);
      for (let i = 0; i < 40 && !fs.readFileSync(file, "utf8"); i++)
        await wait(100);
      assert.equal(fs.readFileSync(file, "utf8"), text);
      assert.equal(requests.length, 2);
      console.log(
        "VS Code launched. No stale input. Temporary file contents verified.",
      );
    } finally {
      if (ownsFocus()) close(driver.active(), 16, 0, 0);
    }
  };
};
