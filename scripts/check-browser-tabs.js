// Interactive Windows smoke check. Only operate on this process's temporary
// Chrome profile and only while its synthetic pages have foreground focus.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawn } = require("node:child_process");
const { pathToFileURL } = require("node:url");
const { setTimeout: wait } = require("node:timers/promises");
if (!process.versions.electron)
  require("koffi")
    .load("user32.dll")
    .func("void *SetThreadDpiAwarenessContext(intptr_t)")(-4);
const driver = require("../app/native");
const owner = require("koffi")
  .load("user32.dll")
  .func("uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)");
async function smoke(count, voice, newTabOnly = false) {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "JiwaTabs-"));
  const prefix = path.basename(profile);
  const pages = Array.from({ length: count }, (_, i) => {
    const file = path.join(profile, String(i) + ".html");
    fs.writeFileSync(
      file,
      "<style>body{min-height:4000px}</style><script>addEventListener('scroll',()=>{if(scrollY>0&&!document.title.includes(' scrolled'))document.title+=' scrolled'})</script><title>" +
        prefix +
        "-" +
        i +
        "</title><h1>Jiwa isolated test</h1><button style='font-size:24px;padding:18px;margin:42px' onclick=\"document.title+=' clicked';this.innerText='Connected'\">Test Connect</button><div role='tablist'><div role='tab'><button>Close</button><button>New tab</button></div></div>",
    );
    return pathToFileURL(file).href;
  });
  const chrome = spawn(
    path.join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"),
    [
      "--user-data-dir=" + profile,
      "--no-first-run",
      "--disable-sync",
      "--disable-background-networking",
      "--no-default-browser-check",
      "--disable-extensions",
      "--disable-component-update",
      ...pages,
    ],
    { stdio: "ignore" },
  );
  const reader = require("../app/controls/windows").tabReader();
  function focused() {
    const pid = [0];
    return (
      owner(driver.active(), pid) &&
      pid[0] === chrome.pid &&
      chrome.exitCode === null
    );
  }
  try {
    console.log(prefix);
    reader.prepare();
    // Wait for this profile, even when Chrome launched behind the dashboard.
    const desktop = new (require("../app/desktop-state").Desktop)();
    for (let i = 0; i < 50; i++) {
      await wait(200);
      if (focused()) {
        await wait(700);
        if (focused()) break;
      }
      const mine = (await desktop.fresh()).find((win) => {
        const pid = [0];
        return (
          win.title.includes(prefix) &&
          owner(BigInt(win.id), pid) &&
          pid[0] === chrome.pid &&
          chrome.exitCode === null
        );
      });
      if (mine) await desktop.focus(mine);
    }
    if (!focused()) throw Error("Test window not focused");
    console.time("read");
    const view = await reader.read();
    console.timeEnd("read");
    const assert = require("node:assert/strict");
    assert.equal(view?.tabs.length, pages.length);
    assert.ok(view.tabs.every((t) => t.name.includes(prefix)));
    const { closeTabs } = require("../app/browser-tabs");
    const check = () => {
      assert.ok(focused(), "Test window no longer active");
      assert.ok(!driver.typing(), "Keyboard in use");
      assert.ok(!driver.pressing(), "Mouse button held");
    };
    const handle = driver.active();
    const context = {
      windowClosed: () => !driver.isWindow(handle),
      reader: {
        read: async (...args) => {
          const v = await reader.read(...args);
          assert.ok(v?.tabs.every((t) => t.name.includes(prefix)));
          return v;
        },
      },
      check,
      move: ([x, y]) => {
        check();
        driver.move({ x, y });
      },
      click: ([x, y]) => {
        check();
        driver.click({ x, y }, "left", 1);
      },
    };
    if (newTabOnly) {
      const { openTab } = require("../app/browser-tabs");
      if (voice) {
        await voice("named_click", check);
        check();
        const changed = await reader.read();
        assert.equal(
          changed.tabs.find((t) => t.selected).name.split(" clicked").length,
          2,
        );
        console.log("Named control clicked exactly once on synthetic page");
        await voice("scroll", check);
        let moved = false;
        for (let i = 0; i < 10 && !moved; i++) {
          await wait(100);
          check();
          const active = (await reader.read()).tabs.find((tab) => tab.selected);
          moved = active?.name.includes(" clicked scrolled");
        }
        assert.ok(moved, "Scroll did not move the selected test page");
        console.log("Real scroll verified on the selected Chrome page");
      }
      const opened = voice
        ? await voice("new_tab", check)
        : await openTab({ ...context, reader });
      console.log(opened);
      check();
      const after = await reader.read();
      assert.equal(after.tabs.length, pages.length + 1);
      assert.ok(
        after.tabs.some(
          (tab) => tab.selected && !view.tabs.some((old) => old.id === tab.id),
        ),
      );
      console.log("Verified a new selected tab in an isolated browser");
      return;
    }
    let expected = pages.length;
    for (const text of ["current", "index:2", "count:2", "others", "all"]) {
      check();
      const before = await reader.read();
      const active = before.tabs.find((t) => t.selected);
      const wanted = text === "index:2" ? before.tabs[1] : active;
      console.time(text);
      const result = voice
        ? await voice(text, check)
        : await closeTabs({ text }, context);
      console.timeEnd(text);
      console.log(result);
      if (text === "all") {
        assert.equal(context.windowClosed(), true);
        break;
      }
      expected =
        text === "others" ? 1 : expected - (text === "count:2" ? 2 : 1);
      check();
      const after = await reader.read();
      assert.equal(after.tabs.length, expected);
      assert.equal(
        after.tabs.some((t) => t.name === wanted.name),
        text === "others",
      );
    }
  } finally {
    reader.stop();
    if (chrome.exitCode === null) chrome.kill();
    await wait(600);
    if (
      path.dirname(fs.realpathSync(profile)) === fs.realpathSync(os.tmpdir()) &&
      /^JiwaTabs-[\w-]+$/.test(prefix)
    )
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 5 });
  }
}
module.exports = smoke;
if (require.main === module)
  smoke(
    Number(process.argv[2]) || 6,
    undefined,
    process.argv.includes("--new-tab"),
  ).catch((err) => {
    console.error(err);
    process.exitCode = 1;
  });
