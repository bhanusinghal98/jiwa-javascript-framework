// Exercise the real Win32 placement and undo code against this process only.
const { app, BrowserWindow, screen } = require("electron");
const { mkdtempSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const assert = require("node:assert/strict");
const { setTimeout: wait } = require("node:timers/promises");
const { Layouts, layoutArea } = require("../app/layout");
const { layoutWindow } = require("../app/window-control");
const { desktopRequest } = require("../app/desktop-voice");
const own = new Map();
app.setPath("userData", mkdtempSync(join(tmpdir(), "jiwa-layout-")));
require("../app/controls/front").windows = () => (handle) =>
  own.get(handle)?.identity || null;
app
  .whenReady()
  .then(async () => {
    assert.equal(process.platform, "win32");
    const wins = [];
    for (const [i, id] of [
      "notepad.exe",
      "paint.exe",
      "code.exe",
      "winword.exe",
    ].entries()) {
      const w = new BrowserWindow({
        title: "Jiwa layout test " + (i + 1),
        width: 380,
        height: 290,
        x: 30 + 40 * i,
        y: 55 + 32 * i,
        show: false,
        skipTaskbar: true,
        focusable: true,
      });
      wins.push(w);
      const handle = w.getNativeWindowHandle().readBigUInt64LE();
      own.set(handle, { identity: { id }, w });
      w.on("closed", () => own.delete(handle));
      w.showInactive();
    }
    await wait(250);
    const before = wins.map((w) => w.getBounds());
    const layouts = new Layouts();
    async function run(text) {
      const request = desktopRequest(text);
      assert.ok(request, text);
      const result = await layouts.run(request, {
        area: (n) => layoutArea(screen, n),
        group: async (name) => {
          const group = await layoutWindow(name, "win32", true);
          assert.ok(group.every((e) => own.has(e.id)));
          return group;
        },
        find: async (name) => {
          const entry = await layoutWindow(name);
          assert.ok(own.has(entry?.id), "expected our test window for " + name);
          return entry;
        },
        open: () => assert.fail("Never open external apps"),
        check: async () => {},
      });
      console.log(text, result);
    }
    await run("Notepad aur Paint ko side by side laga do");
    assert.ok(wins[0].getBounds().x < wins[1].getBounds().x);
    await run("swap sides");
    assert.ok(wins[0].getBounds().x > wins[1].getBounds().x);
    await run("undo last layout");
    await assert.rejects(run("undo last layout"), /Arrange two/);
    // A single undo reverses only the last step, so save the new starting state.
    const baseline = wins.map((w) => w.getBounds());
    await run("Notepad, Paint, VS Code aur Word ko grid mein laga do");
    assert.ok(wins[0].getBounds().y < wins[2].getBounds().y);
    await run("pichla layout wapas lao");
    for (const [i, w] of wins.entries()) {
      for (const k of Object.keys(before[i]))
        assert.ok(
          Math.abs(w.getBounds()[k] - baseline[i][k]) <= 2,
          k + " did not restore",
        );
    }
    for (const entry of own.values()) entry.identity = { id: "chrome.exe" };
    await run("tile Chrome windows");
    assert.equal(
      new Set(wins.map((w) => JSON.stringify(w.getBounds()))).size,
      4,
    );
    await run("undo layout");
    console.log("Isolated Win32 layout check passed");
    // Use a separate observer so these test windows are external to Jiwa.
    // The native enumerator receives only this test process's live handles.
    const { stdout } = await require("node:util").promisify(
      require("node:child_process").execFile,
    )(
      process.execPath,
      [
        "-e",
        `
        const {minimizeAll,visibleWindows}=require("./app/window-control");
        const scope=new Set(process.argv.slice(1).map(BigInt));
        if(scope.size!==4)throw Error("Unexpected test windows");
        const options={list:()=>visibleWindows(scope),check:async()=>{}};
        (async()=>{
          console.log(await minimizeAll(options));
          console.log(await minimizeAll(options));
        })().catch(err=>{console.error(err);process.exitCode=1;});
      `,
        ...[...own.keys()].map(String),
      ],
      {
        env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
        windowsHide: true,
        timeout: 6500,
      },
    );
    console.log(stdout.trim());
    assert.match(stdout, /Minimized 4 windows/);
    assert.match(stdout, /No visible app windows/);
    assert.ok(wins.every((w) => w.isMinimized()));
    console.log(
      "Isolated minimize all passed and a repeated command restored nothing",
    );
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
setTimeout(() => app.exit(2), 20000).unref();
