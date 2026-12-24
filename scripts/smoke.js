process.on("uncaughtException", (e) => {
  console.error(e);
  process.exitCode = 1;
});
setTimeout(() => {
  console.error("Smoke timeout");
  process.exit(1);
}, 60000).unref();
const {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  nativeImage,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
} = require("electron");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { translate } = require("../app/i18n");
const fs = require("node:fs");
const dir = fs.mkdtempSync(
  require("node:path").join(require("node:os").tmpdir(), "opensky-test-"),
);
app.setPath("userData", dir);
// Keep a login entry out of the real desktop config while the smoke test runs.
const xdg = require("node:path").join(dir, "xdg");
process.env.XDG_CONFIG_HOME = xdg;
app.getPreferredSystemLanguages = () => ["en-US"];
delete process.env.OPENAI_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
delete process.env.DEEPSEEK_API_KEY;
process.env.OPENSKY_CUSTOM_API_KEY = "synthetic-gateway-key";
process.env.OPENSKY_CUSTOM_BASE_URL = "https://gateway.example.com/team/v1/";
delete process.env.OPENROUTER_API_KEY;
delete process.env.TRUSTEDROUTER_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
// Never open a page, a system prompt or System Settings during the test.
shell.opened = [];
shell.openExternal = async (url) => {
  shell.opened.push(url);
};
const access = { microphone: "not-determined", screen: "", input: false };
if (process.platform === "darwin") {
  systemPreferences.getMediaAccessStatus = (kind) => access[kind];
  systemPreferences.isTrustedAccessibilityClient = () => access.input;
  systemPreferences.askForMediaAccess = async () => {
    access.microphone = access.refuse ? "denied" : "granted";
    return !access.refuse;
  };
}
// The screen is simulated here. Don’t ask GNOME to share the real one.
delete process.env.WAYLAND_DISPLAY;
delete process.env.OPENSKY_WAYLAND_LOCAL;
// Linux test machines have no system key store. Simulate one that starts locked
// so setup can show that no key is saved until it opens.
const store = { locked: process.platform === "linux" };
if (process.platform === "linux")
  Object.assign(safeStorage, {
    isEncryptionAvailable: () => !store.locked,
    getSelectedStorageBackend: () =>
      store.locked ? "basic_text" : "gnome_libsecret",
    encryptString: (text) => Buffer.from(text).map((byte) => byte ^ 0x5a),
    decryptString: (data) =>
      Buffer.from(data)
        .map((byte) => byte ^ 0x5a)
        .toString(),
  });
// Speech servers are simulated here. npm run test:whisper runs the real one.
process.env.OPENSKY_WHISPER_PORT = "8178";
if (process.platform === "linux") {
  const probe = require("node:path").join(__dirname, "smoke-wayland.js");
  for (const scenario of ["stale-hyprland", "no-display", "niri"]) {
    const { status, stderr, stdout } = require("node:child_process").spawnSync(
      process.execPath,
      [probe, dir, scenario],
      { encoding: "utf8", timeout: 8000 },
    );
    assert.equal(status, scenario === "niri" ? 0 : 1, scenario + "\n" + stderr);
    if (scenario === "niri") assert.match(stdout, /Local commands only/);
    else assert.match(stderr, /OPENSKY_WAYLAND_LOCAL requires/);
  }
  console.log("Wayland local-only startup passed");
}
// Keep a reference to the same driver the command handler uses so tests
// can intercept all input, including the Linux factory's return value.
const driver =
  process.platform === "linux"
    ? require("../app/linux").linux()
    : require("../app/native");
if (process.platform === "linux") require("../app/linux").linux = () => driver;
require("../app/codex").Server = class {
  async account() {
    return false;
  }
  close() {}
};
// Keys are checked here without contacting any service.
const keys = { refuse: "", seen: [] };
Object.assign(require("../app/connections"), {
  async checkKey(...args) {
    keys.seen.push(args);
    if (keys.refuse) throw Error(keys.refuse);
  },
});
const start = performance.now();
// Keep local performance samples out of the public CI log.
const logTiming = (...args) => {
  if (!process.env.CI) console.log(...args);
};
// Deny display capture during the login-start check and count the requests.
// Wrapping here, before app/main registers its handler, keeps the real screen
// out of reach until a manual launch is expected to share it.
let denyDisplay = false;
let displayRequests = 0;
let displayWrapped = false;
app.whenReady().then(() => {
  const target = session.defaultSession;
  const register = target.setDisplayMediaRequestHandler.bind(target);
  target.setDisplayMediaRequestHandler = (handler) => {
    displayWrapped = true;
    return register((request, callback) => {
      if (!denyDisplay) return handler(request, callback);
      displayRequests++;
      callback({});
    });
  };
});
require("../app/main");
assert.equal(process.env.OPENSKY_CUSTOM_API_KEY, undefined);
app
  .whenReady()
  .then(async () => {
    const until = async (test, what) => {
      for (let i = 0; i < 200; i++) {
        if (await test()) return;
        await wait(25);
      }
      throw Error("Timeout waiting for " + what);
    };
    let bar;
    await until(() => {
      bar = BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("bar.html"),
      );
      return bar;
    }, "the bar");
    const run = (code) => bar.webContents.executeJavaScript(code, true);
    const check = async (code) => {
      for (let i = 0; i < 160; i++) {
        if (await run(code)) return;
        await wait(25);
      }
      throw Error(
        "Timeout waiting for " +
          code +
          " " +
          (await run("JSON.stringify([mode, said, document.body.innerText])")),
      );
    };
    // The environment names a server, so nothing is missing at first. Setup
    // has to be tested like a first launch, without any connection.
    await require("./smoke-setup")({ bar, access, until, keys, store });
    logTiming("Setup finished after", Math.round(performance.now() - start));

    // A login launch or a request for a different mode must leave this
    // session hidden. An explicit second launch in the same mode reveals it.
    bar.hide();
    const secondLaunch = (args, waylandOnly) =>
      app.emit("second-instance", {}, ["opensky", ...args], dir, {
        waylandOnly,
      });
    secondLaunch(["--login"], false);
    assert(!bar.isVisible());
    secondLaunch([], true);
    assert(!bar.isVisible());
    secondLaunch([], false);
    assert(bar.isVisible());
    await require("./smoke-controls")(bar);
    const prefs = () => run('sky.invoke("settings")');
    const saved = () =>
      JSON.parse(
        fs.readFileSync(
          require("node:path").join(dir, "preferences.json"),
          "utf8",
        ),
      );

    // Settings, one page at a time. The whole row is the control.
    const open = async (page) => {
      await run(`openSettings("${page}")`);
      await check(`page === "${page}"`);
    };
    const row = (text) =>
      `[...$("settings").querySelectorAll("button, .ln")].find((b) => b.textContent.startsWith(${JSON.stringify(text)}))`;
    // Nothing opens a process or a network connection on these pages.
    for (const page of [
      "main",
      "ai",
      "switch",
      "voice",
      "language",
      "ask",
      "access",
      "shortcut",
      "more",
      "commands",
      "instructions",
      "updates",
    ]) {
      await open(page);
      await check(
        "innerWidth === 352 && panel.scrollWidth <= panel.clientWidth",
      );
      assert(
        await run(
          '[...$("settings").querySelectorAll("button")].every((b) => b.offsetHeight >= 24 && (b.textContent.trim() || b.ariaLabel))',
        ),
        page + " has a button without a name or too small to press",
      );
      if (process.env.SKY_TEST_IMAGES)
        fs.writeFileSync(
          require("node:path").join(process.env.SKY_TEST_IMAGES, page + ".png"),
          (await bar.webContents.capturePage()).toPNG(),
        );
    }
    // On a short display the page scrolls and the window never grows past it.
    const matchDisplay = screen.getDisplayMatching;
    const display = screen.getDisplayMatching(bar.getBounds());
    try {
      screen.getDisplayMatching = () => ({
        ...display,
        workArea: { ...display.workArea, height: 320 },
      });
      await open("main");
      await run('$("settings").style.maxHeight = "296px"; fit()');
      await check("innerWidth === 352 && innerHeight <= 297");
      await run('$("settings").scrollTop = $("settings").scrollHeight');
      assert(await run('$("settings").scrollTop > 0'));
      // Each Back step returns to the row that opened that page.
      const top = await run('$("settings").scrollTop');
      await run(row("More") + ".click()");
      await run(row("Instructions") + ".click()");
      await run('$("settings").querySelector(".head button").click()');
      assert(await run("document.activeElement === " + row("Instructions")));
      await run(
        'document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }))',
      );
      assert(await run("document.activeElement === " + row("More")));
      assert.equal(await run('$("settings").scrollTop'), top);
    } finally {
      screen.getDisplayMatching = matchDisplay;
      await run("setRoom(); fit()");
    }
    console.log("Every settings page fits the bar and names its buttons");

    await open("ask");
    assert.equal((await prefs()).reviewMode, "matters");
    assert.equal((await prefs()).shareControls, false);
    await run(row("Every click") + ".click()");
    await check('prefs.reviewMode === "all"');
    assert.equal(saved().reviewMode, "all");
    await run(row("Never") + ".click()");
    await check(
      'prefs.reviewMode === "never" && !!$("settings").querySelector(".tip.warn")',
    );
    await run(row("Only when") + ".click()");
    await check('prefs.reviewMode === "matters"');
    await open("more");
    assert.equal(
      (await prefs()).pointerMode,
      process.platform === "win32" ? "standard" : "sensitive",
    );
    await run(
      '[...$("settings").querySelectorAll(".seg button")].find((b) => b.textContent === "Less").click()',
    );
    await check('prefs.pointerMode === "controller"');
    assert.equal(saved().pointerMode, "controller");
    // A value the app doesn't offer is refused, and nothing changes.
    for (const [name, value] of [
      ["reviewMode", "sometimes"],
      ["provider", "custom"],
      ["onboarded", false],
      ["__proto__", {}],
    ])
      await assert.rejects(
        run(
          `sky.invoke("set", ${JSON.stringify(name)}, ${JSON.stringify(value)})`,
        ),
        /couldn’t be changed/,
      );
    // The login entry is opt-in and must be removable again. Linux writes an
    // autostart file; other platforms use Electron login items and skip here.
    const before = await prefs();
    assert.equal(before.startAtLogin, false);
    assert.equal(before.startedAtLogin, false);
    await open("main");
    if (process.platform === "linux") {
      const entry = require("node:path").join(
        xdg,
        "autostart",
        "opensky.desktop",
      );
      await run(row("Open at login") + ".click()");
      await check("prefs.startAtLogin === true");
      assert.match(fs.readFileSync(entry, "utf8"), / --login$/m);
      await run(row("Open at login") + ".click()");
      await check("prefs.startAtLogin === false");
      assert.equal(fs.existsSync(entry), false);
      // A path that is not a folder must not stop the rest of Settings loading.
      const blocking = require("node:path").join(xdg, "autostart");
      fs.rmSync(blocking, { recursive: true, force: true });
      fs.writeFileSync(blocking, "not a folder");
      const broken = await prefs();
      assert.equal(broken.startAtLogin, false);
      assert.match(broken.startAtLoginError, /autostart/);
      fs.rmSync(blocking);
      assert.equal((await prefs()).startAtLoginError, "");
      console.log("Start at login entry written and removed");
      console.log("Unreadable start at login status keeps settings usable");
    } else {
      assert.equal(before.startAtLoginAvailable, false);
      assert(await run("!" + row("Open at login")));
      console.log("Start at login needs an installed app on this platform");
    }

    // Switching opens setup at that step. The connection that worked stays
    // until the new one does.
    await open("switch");
    await run(row("API key") + ".click()");
    const setupWindow = () =>
      BrowserWindow.getAllWindows().find((w) =>
        w.webContents.getURL().endsWith("setup.html"),
      );
    await until(() => setupWindow()?.isVisible(), "setup for another AI");
    const setup = (code) =>
      setupWindow().webContents.executeJavaScript(code, true);
    await until(() => setup('step === "key" && single'), "the key screen");
    assert.equal((await prefs()).provider, "openrouter");
    assert.equal(
      await setup('view.querySelector(".foot .rnd")'),
      null,
      "Opened for one thing, so there's nothing to go back to",
    );
    await setup(
      `{const f=view.querySelector(".field");f.value="AIza"+"x".repeat(35);f.oninput();$("next").click()}`,
    );
    await until(() => !setupWindow(), "setup to close after connecting");
    await check('prefs.provider === "gemini"');
    const google = await prefs();
    assert.equal(google.model, "gemini-4-live");
    assert.equal(google.hears, "ai");
    assert.equal(google.autoListen, false);
    assert(!JSON.stringify(google).includes("AIza"));
    assert(!JSON.stringify(saved()).includes("AIza"));
    // Moving to a service without a key is refused, and keeps the old one.
    await assert.rejects(
      run(
        'sky.invoke("connect", { connection: "deepseek", model: "deepseek-flash" })',
      ),
      /API key/,
    );
    assert.equal((await prefs()).provider, "gemini");
    // A custom server's key is bound to its address.
    await assert.rejects(
      run(
        'sky.invoke("connect", { connection: "custom", model: "m", address: "http://remote.example.com/v1" })',
      ),
      /https:/,
    );
    await run(
      'sky.invoke("connect", { connection: "custom", model: "@org/vision+local", address: "https://gateway.example.com/team/v1" })',
    );
    await check(
      'prefs.provider === "custom" && prefs.model === "@org/vision+local" && prefs.configured',
    );
    assert(!JSON.stringify(await prefs()).includes("synthetic-gateway-key"));
    console.log("Switching AI keeps keys private and bound to their service");

    const send = (value) =>
      run(
        "closeSettings();closeSheet();show('idle');input.value=" +
          JSON.stringify(value) +
          ';$("command").requestSubmit()',
      );
    const notice = (text) =>
      check(
        `$("sheet").dataset.kind === "notice" && $("sheet").innerText.includes(${JSON.stringify(text)})`,
      );
    // GitHub is named before the first daily check. Only an answer counts, and
    // the message never covers Settings or what someone is typing.
    {
      const shown = `!$("sheet").hidden && $("sheet").dataset.kind === "offer"`;
      const { Updates } = require("../app/updates");
      const { shouldTell } = Updates.prototype;
      const reopen = async () => {
        app.emit("second-instance", {}, [], "", {});
        await wait(300);
      };
      await run('closeSheet();show("idle")');
      await reopen();
      assert(!(await run(shown)), "Only an installed app checks every day");
      // Pretend to be an installed app that starts after setup. The real
      // schedule still sees an app that isn't installed and stays off.
      Updates.prototype.shouldTell = (choice) => typeof choice !== "boolean";
      assert.equal(saved().automaticUpdates, undefined);
      assert.equal((await prefs()).automaticUpdates, false);
      await run('closeSheet();show("idle");openSettings()');
      await reopen();
      assert(!(await run(shown)), "The message covered Settings");
      await run('closeSettings();input.value="half a request"');
      await reopen();
      assert(!(await run(shown)), "The message covered typing");
      await run('input.value="";refresh()');
      await reopen();
      await check(shown);
      assert.match(await run('$("sheet").innerText'), /GitHub/);
      assert.equal(saved().automaticUpdates, undefined);
      await run('$("sheet").querySelector(".pri").click()');
      await check("prefs.automaticUpdates === true");
      assert.equal(saved().automaticUpdates, true);
      await reopen();
      assert(!(await run(shown)), "The message came back after an answer");
      // A leftover message can't undo a choice made since.
      await run('sky.send("next", "daily:off")');
      await wait(100);
      assert.equal(saved().automaticUpdates, true);
      Updates.prototype.shouldTell = shouldTell;
      console.log("Daily update checks name GitHub and wait for an answer");
    }
    const t = performance.now();
    await send("label Hello");
    await check('mode === "done" && said === "Done"');
    logTiming(
      "Label dispatch observed within",
      Math.round(performance.now() - t),
      "ms",
    );
    const overlay = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("overlay.html"),
    );
    // The bar and overlay receive separate IPC messages. The bar can display
    // Done before the overlay renderer has inserted the label.
    const waitForLabel = (text) =>
      overlay.webContents.executeJavaScript(`new Promise((resolve, reject) => {
        const expected = ${JSON.stringify(text)}
        const observer = new MutationObserver(check)
        const timer = setTimeout(() => {
          observer.disconnect()
          reject(Error("Missing overlay label " + expected))
        }, 4000)
        function check() {
          if (document.body.innerText !== expected) return
          observer.disconnect()
          clearTimeout(timer)
          resolve(true)
        }
        observer.observe(document.body, { childList: true, subtree: true })
        check()
      })`);
    await waitForLabel("Hello");
    // Two identically named controls, without reading the user's windows.
    const { Guard } = require("../app/controls/guard");
    const { controlMap } = require("../app/controls/map");
    const originalMap = Guard.prototype.map;
    try {
      Guard.prototype.map = async () =>
        controlMap(
          {
            window: "test",
            controls: [0, 960].map((x) => ({
              id: String(x),
              x,
              y: 0,
              width: 40,
              height: 12,
              role: "button",
              name: "Save",
            })),
          },
          { x: 0, y: 0, width: 1000, height: 800 },
        );
      await send("show numbers");
      await check('input.placeholder.includes("hide numbers")');
      await waitForLabel("1\n2");
      assert(
        await overlay.webContents.executeJavaScript(`
        [...document.querySelectorAll(".number")].every(el=>{
          const b=el.getBoundingClientRect()
          return b.left>=0 && b.right<=innerWidth && b.top>=0 && b.bottom<=innerHeight
        })`),
      );
      await send("hide numbers");
      await check('input.placeholder === "Numbers hidden."');
      assert(!overlay.isVisible());
      await send("click two");
      await check('input.placeholder.includes("No matching number")');
    } finally {
      Guard.prototype.map = originalMap;
    }
    assert(
      await overlay.webContents.executeJavaScript(`
      [[500,400],[0,0],[1000,1000],[5,998],[995,1]].every(([x,y])=>{
        const el=document.createElement("div");
        el.className="mark label";
        el.style.left=x/10+"vw";
        el.style.top=y/10+"vh";
        document.body.append(el);
        placeLabel(el,{x,y,text:"Start timer"});
        const label=el.firstChild.getBoundingClientRect();
        const inside=label.left>=7 && label.right<=innerWidth-7 &&
          label.top>=7 && label.bottom<=innerHeight-7;
        const visible=label.bottom<y*innerHeight/1000 ||
          label.top>y*innerHeight/1000;
        el.remove();
        return inside && visible;
      })`),
    );
    // Level and upright lines are thinner than their stroke. Don't clip them.
    const line = { action: "line", x: 300, y: 300 };
    overlay.webContents.send("mark", { ...line, w: 400, h: 1 });
    overlay.webContents.send("mark", { ...line, w: 1, h: 400 });
    assert(
      await overlay.webContents.executeJavaScript(`new Promise((resolve) => {
        function check() {
          const lines = [...document.querySelectorAll(".line line")];
          if (lines.length < 2) return setTimeout(check, 25);
          resolve(lines.every((line) => {
            const b = line.ownerSVGElement.getBoundingClientRect();
            const x = b.left + b.width / 2, y = b.top + b.height / 2;
            const level = b.width > b.height;
            // The line starts exactly where it was asked for.
            const mark = line.closest(".mark").getBoundingClientRect();
            if (Math.abs(b.left - mark.left) > 1 ||
              Math.abs(b.top - mark.top) > 1) return false;
            return [-1.5, 1.5].every((d) => line ===
              document.elementFromPoint(level ? x : x + d, level ? y + d : y));
          }));
        }
        check();
      })`),
    );
    overlay.webContents.send("clear");
    const times = [];
    for (let i = 0; i < 20; i++) {
      const begin = performance.now();
      await send("label Test" + i);
      await waitForLabel("Test" + i);
      times.push(performance.now() - begin);
    }
    if (process.env.OPENSKY_SAMPLE_TIMES)
      logTiming(
        JSON.stringify({ labelMs: times.map((t) => Number(t.toFixed(3))) }),
      );
    times.sort((a, b) => a - b);
    logTiming(
      "Warm submit to overlay DOM (20 samples), median",
      ((times[9] + times[10]) / 2).toFixed(1),
      "ms, p95",
      times[18].toFixed(1),
      "ms",
    );
    // Save and run through the real command bar before configuring a model.
    await send('save workflow badge ["label Ready"]');
    await check('said === "Saved badge"');
    await send("run workflow badge");
    await check('said === "Workflow complete"');
    await waitForLabel("Ready");
    await send("delete workflow badge");
    await check('said === "Deleted badge"');
    await send("run workflow badge");
    await check('$("sheet").innerText.includes("Workflow not found")');
    console.log("Offline workflow save, replay and deletion passed");

    // Without an AI, a question keeps its words and opens the choice of one.
    await run(
      'sky.invoke("connect", { connection: "here", model: "qwen3-vl-2b" })',
    );
    await run('sky.invoke("set", "language", "ar")');
    await check('input.lang === "ar" && prefs.language === "ar"');
    assert.equal((await prefs()).pointerMode, "controller");

    // The renderer and the frameless native window must agree on the size.
    // An invisible larger window could still intercept desktop clicks.
    await run('over = false; closeSheet(); show("idle")');
    await check("innerWidth === 240 && innerHeight === 42");
    assert.deepEqual(
      [bar.getBounds().width, bar.getBounds().height],
      [240, 42],
    );
    await run('finish({ kind: "reply", text: "مرحبا ".repeat(200) })');
    await check("innerHeight > 200 && innerHeight < 340 && innerWidth === 352");
    const reply = 'document.querySelector(".reply")';
    await check(
      `panel.scrollWidth <= panel.clientWidth && ${reply}.scrollHeight > ${reply}.clientHeight`,
    );
    // Streaming replies send the full text so far, then the final answer.
    // Neither moves the place someone is reading.
    const reading = await run(
      `${reply}.focus(); ${reply}.scrollTop = 40; ${reply}.scrollTop`,
    );
    bar.webContents.send("ui", "answering", "مرحبا ".repeat(260));
    await check(`mode === "working" && ${reply}.scrollTop === ${reading}`);
    assert(
      await run(`document.activeElement === ${reply}`),
      "Streaming lost keyboard focus",
    );
    bar.webContents.send("ui", "end", {
      kind: "reply",
      text: "مرحبا ".repeat(300),
    });
    await check(`mode === "idle" && ${reply}.scrollTop === ${reading}`);
    assert(
      await run(`document.activeElement === ${reply}`),
      "Completion lost keyboard focus",
    );
    const lead = "See https://example.org first.";
    bar.webContents.send("ui", "answering", lead);
    await check(`${reply}.querySelector("a") !== null`);
    await run(`${reply}.querySelector("a").focus()`);
    bar.webContents.send("ui", "answering", lead + "\nMore");
    await check(`${reply}.textContent.endsWith("More")`);
    assert(await run(`document.activeElement === ${reply}.querySelector("a")`));
    await run(`getSelection().selectAllChildren(${reply}.firstChild)`);
    bar.webContents.send("ui", "end", {
      kind: "reply",
      text: lead + "\nMore details",
    });
    await check(`mode === "idle" && ${reply}.textContent.endsWith("details")`);
    assert.equal(await run("getSelection().toString()"), lead);
    // Replies are data. They can't bring markup or run anything.
    await run(
      'finish({ kind: "reply", text: "<img src=x onerror=alert(1)> **Safe** [a](javascript:alert(1))" })',
    );
    assert(
      await run(
        `!${reply}.querySelector("img, a, script") && ${reply}.textContent.includes("<img")`,
      ),
    );
    await run(
      'document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); document.onkeydown(new KeyboardEvent("keydown", { key: "Escape" }))',
    );
    await until(() => !bar.isVisible(), "Esc to close the reply, then hide");
    secondLaunch([], false);
    await check(
      '$("sheet").hidden && innerWidth === 240 && innerHeight === 42',
    );
    await run('$("gear").click()');
    await check('innerWidth === 352 && page === "main"');
    await run('$("gear").click()');
    await check(
      "innerWidth === 240 && innerHeight === 42 && document.activeElement === input",
    );
    console.log("Compact bar, long reply and settings round trip passed");
    await send("label مرحبًا");
    await check('said === "Done"');
    await waitForLabel("مرحبًا");
    assert.equal(
      await overlay.webContents.executeJavaScript(
        "getComputedStyle(document.querySelector('.label span')).direction",
      ),
      "rtl",
    );
    await run('sky.invoke("set", "language", "auto")');
    console.log("Language selection and RTL labels passed");

    // Speech that isn’t running yet says so, and typing still works.
    {
      const originalFetch = global.fetch;
      const requests = [];
      try {
        global.fetch = async (url) => {
          requests.push(url);
          if (requests.length === 1) throw new TypeError("offline");
          return Response.json({ status: "loading" });
        };
        await run('sky.invoke("set", "voice", true)');
        // A microphone that macOS turned off leads to its switch, not to Whisper.
        if (process.platform === "darwin") {
          await run("beginVoice()");
          await notice("can’t hear you");
          assert.deepEqual(requests, []);
          access.microphone = "granted";
        }
        await run("beginVoice()");
        await notice("Voice couldn’t start");
        await check('$("sheet").innerText.includes("Cannot reach")');
        await run('$("sheet").querySelector(".pri").click()');
        await check('$("sheet").innerText.includes("did not report ready")');
        await run('$("sheet").querySelector(".sec").click()');
        await check('$("sheet").hidden && mode === "idle"');
        assert(await run("!voice && !stream && !busy && !display"));
        assert.equal(shell.opened.length, 0, "Nothing may open a browser");
        const { endpoint } = require("../app/local-services");
        assert.deepEqual(
          requests,
          Array(2).fill(endpoint("whisper") + "/health"),
        );
        if (process.platform === "win32") {
          const target = new BrowserWindow({ width: 240, height: 120 });
          const dialog = new BrowserWindow({ show: false });
          const active = driver.active;
          const press = driver.press;
          const blur = bar.blur;
          const focus = driver.focus;
          const typing = driver.typing;
          const cursor = screen.getCursorScreenPoint;
          const transcript = Promise.withResolvers();
          const keys = [];
          const speak = () => {
            for (let i = 0; i < 17; i++)
              ipcMain.emit("audio", {}, Buffer.alloc(640, i < 4 ? 8 : 0));
          };
          try {
            driver.press = (key) => keys.push(key);
            const ready = async (url) =>
              url.endsWith("/health")
                ? Response.json({ status: "ok" })
                : transcript.promise;
            global.fetch = ready;
            target.focus();
            assert(target.isFocused());
            // Restrict the foreground adapter to our test windows.
            const handle = target.getNativeWindowHandle().readBigUInt64LE();
            const other = dialog.getNativeWindowHandle().readBigUInt64LE();
            driver.active = () =>
              target.isFocused() ? handle : dialog.isFocused() ? other : null;
            driver.focus = (win) => {
              assert.equal(win, handle);
              target.focus();
            };
            secondLaunch([], false);
            assert(bar.isFocused());
            assert(await run('sky.invoke("voice")'));
            assert(target.isFocused(), "Voice did not return to the target");
            await run('sky.send("stop")');

            // Simulate a failed first handoff and different OS fallback targets.
            bar.blur = () => {};
            driver.focus = () => 0;
            let transcriptions = 0;
            global.fetch = async (url) => {
              if (url.endsWith("/health"))
                return Response.json({ status: "ok" });
              transcriptions++;
              return Response.json({ text: "Press down" });
            };
            for (const next of [dialog, null]) {
              target.focus();
              secondLaunch([], false);
              assert(bar.isFocused());
              bar.once("hide", () => {
                if (next) next.show();
                else driver.active = () => null;
              });
              const session = await run('sky.invoke("voice")');
              assert.equal(driver.active(), next ? other : null);
              speak();
              assert.equal(session, undefined);
              await check(
                '$("sheet").innerText.includes("Click the window") && !busy',
              );
              assert.equal(transcriptions, 0);
              assert.deepEqual(keys, []);
              if (next) dialog.hide();
            }

            global.fetch = ready;
            driver.active = () => (target.isFocused() ? handle : null);
            target.focus();
            secondLaunch([], false);
            bar.once("hide", () => target.focus());
            assert(await run('sky.invoke("voice")'));
            assert(bar.isVisible() && !bar.isFocused());
            assert(target.isFocused());

            // Hold transcription open while the user returns to the bar.
            driver.typing = () => false;
            screen.getCursorScreenPoint = () => ({ x: 1, y: 1 });
            speak();
            await check('said === "Working"');
            secondLaunch([], false);
            assert(bar.isFocused());
            await check(
              'mode === "paused" && said === "Paused. You took over."',
            );
          } finally {
            bar.blur = blur;
            driver.press = press;
            driver.active = active;
            driver.focus = focus;
            driver.typing = typing;
            screen.getCursorScreenPoint = cursor;
            await run('sky.send("stop")');
            transcript.resolve(Response.json({ text: "" }));
            dialog.destroy();
            target.destroy();
          }
        }
      } finally {
        global.fetch = originalFetch;
      }
      console.log(
        "Whisper recovery checks only local health and leaves voice off",
      );
    }
    // Exercise video, downsampling, cropping and recording without capturing the user's desktop.
    bar.hide();
    const proof = await run(`(async()=>{
    navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas')
      canvas.width=1920;canvas.height=1080
      const ctx=canvas.getContext('2d')
      const timer=setInterval(()=>ctx.fillRect(0,0,100,100),40)
      setTimeout(()=>clearInterval(timer),2000)
      return canvas.captureStream(24)
    }
    const frame=await media('frame')
    const crop=await media('crop',{x:0,y:0,w:500,h:500})
    const previousTrack=display.getVideoTracks()[0], voiceVersion=version
    const data=await media('record',1,true)
    const isolated = previousTrack.readyState==='ended' && !display && !opening && version===voiceVersion
    release()
    return [frame.slice(0,15),crop.slice(0,14),data.byteLength, isolated]
  })()`);
    bar.showInactive();
    assert.equal(proof[0], "data:image/jpeg");
    assert.equal(proof[1], "data:image/png");
    assert(proof[2] > 100);
    assert.equal(
      proof[3],
      true,
      "Recording must release both screens and leave voice running",
    );
    // Route a synthetic screenshot through the real command without replacing
    // the user's clipboard. Verify the PNG carried by Electron's ClipboardItem.
    // This test records a canvas. Keep actual pointer and keyboard activity
    // on the developer's desktop out of this isolated media check.
    const originalCursor = screen.getCursorScreenPoint;
    const originalTyping = driver.typing;
    const originalWrite = clipboard.write;
    let items;
    const intercept = async (entries) => {
      items = entries;
    };
    try {
      assert.equal(typeof originalWrite, "function");
      // Exercise the actual action guard with simulated controller drift.
      let offset = 12;
      let firstRead = true;
      screen.getCursorScreenPoint = () => {
        const x = firstRead ? 1 : 1 + offset;
        firstRead = false;
        return { x, y: 1 };
      };
      driver.typing = () => false;
      clipboard.write = intercept;
      assert.equal(clipboard.write, intercept);
      bar.hide();
      await send("screenshot");
      await check('said==="Screenshot copied"');
      const png = await items[0].getType("image/png");
      const bytes = Buffer.from(await png.arrayBuffer());
      assert.deepEqual(nativeImage.createFromBuffer(bytes).getSize(), {
        width: 1920,
        height: 1080,
      });
      firstRead = true;
      offset = 17;
      items = null;
      await send("screenshot");
      await check('mode==="paused" && said==="Paused. You took over."');
      assert.equal(items, null);
      console.log(
        "Controller drift accepted and deliberate takeover stopped input",
      );
      await require("./smoke-workflows")({ bar, driver, send, check });
    } finally {
      screen.getCursorScreenPoint = originalCursor;
      driver.typing = originalTyping;
      clipboard.write = originalWrite;
      bar.showInactive();
    }
    console.log("Screenshot clipboard item passed");
    const { patchMatches } = require("../app/controls/review");
    const image = (left) => {
      const width = 640,
        height = 360;
      const pixels = Buffer.alloc(width * height * 4, 255);
      for (let row = 160; row < 200; row++) {
        for (let column = left; column < left + 40; column++)
          pixels.writeUInt32LE(0xff000000, 4 * (row * width + column));
      }
      return nativeImage
        .createFromBitmap(pixels, { width, height })
        .toDataURL();
    };
    const samples = [image(40), image(80), image(300)];
    const feedback = new Guard({
      access: { close() {} },
      bounds: () => null,
      read: () => samples.shift(),
      delay: async () => {},
      patchMatches,
    });
    const centerClick = { action: "click", x: 500, y: 500 };
    await feedback.observe(image(0));
    assert.match(
      await feedback.after(centerClick, true),
      /Remaining actions were skipped/,
    );
    assert.match(await feedback.after(centerClick, false), /screen changed/);
    console.log("Local click feedback ignores motion elsewhere");
    // Test launch and teardown with a synthetic microphone and no external provider.
    ipcMain.removeHandler("voice");
    let rate = 24000;
    let voiceCalls = 0;
    ipcMain.handle("voice", async () => {
      voiceCalls++;
      await run(`(()=>{
        const source=new AudioContext()
        const dest=source.createMediaStreamDestination()
        navigator.mediaDevices.getUserMedia=async()=>dest.stream
      })()`);
      return { capture: false, rate };
    });
    // Persist the opt-in, then reload the actual renderer to test cold
    // initialization with the AI and settings someone already has.
    await run('sky.invoke("set", "autoListen", true)');
    const stored = await prefs();
    assert.equal(stored.autoListen, true);
    assert.equal(stored.onboarded, true);
    let settingsCalls = 0;
    ipcMain.removeHandler("settings");
    ipcMain.handle("settings", () => {
      settingsCalls++;
      return { ...stored, startedAtLogin: true };
    });
    // Count voice calls in the handler and deny display requests until the
    // manual launch. Both survive the reload, unlike renderer instrumentation.
    let warmCalls = 0;
    ipcMain.once("warm", () => warmCalls++);
    denyDisplay = true;
    displayRequests = 0;
    const voiceBefore = voiceCalls;
    let loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await wait(1200);
    assert.equal(settingsCalls, 1);
    assert.equal(warmCalls, 0);
    assert.equal(voiceCalls, voiceBefore);
    // displayWrapped proves the deny handler is installed, so a zero count
    // below means the login launch never asked for the screen.
    assert.equal(displayWrapped, true);
    assert.equal(displayRequests, 0);
    assert.equal(await run("!voice && !stream && !context"), true);
    assert.equal(await run('mode === "idle" && $("sheet").hidden'), true);
    // Answering the shortcut after a quiet start still offers voice, and a
    // manual launch keeps honoring automatic listening.
    denyDisplay = false;
    ipcMain.removeHandler("settings");
    ipcMain.handle("settings", () => stored);
    console.log("Login launch stays quiet with automatic listening saved");
    loaded = new Promise((resolve) =>
      bar.webContents.once("did-finish-load", resolve),
    );
    bar.reload();
    await loaded;
    await check('voice && audioReady && mode === "listening"');
    assert.ok(voiceCalls > voiceBefore, "manual launch should call voice");
    // Listening is visible and Stop is always in reach.
    await check(
      'innerHeight === 42 && !$("wave").hidden && !$("stop").hidden && $("stop").getBoundingClientRect().right <= innerWidth',
    );
    bar.webContents.send("ui", "partial", "where did I go over budget");
    await check(
      '$("words").offsetWidth > 0 && innerWidth > 240 && $("stop").getBoundingClientRect().right <= innerWidth',
    );
    const idle = "!voice && !stream && !context";
    await run('$("stop").click()');
    await check(idle);
    console.log("Automatic listening with synthetic audio and Stop passed");
    // Simulate a worklet rejecting after Stop and a successful restart.
    await run(`{
      const original = AudioWorklet.prototype.addModule;
      AudioWorklet.prototype.addModule = function () {
        AudioWorklet.prototype.addModule = original;
        return new Promise((_,reject)=>{ window.abortOld = () => reject(Error("stale worklet")); });
      };
      window.oldStart = beginVoice(); void 0;
    }`);
    await check('typeof window.abortOld==="function"');
    await run('$("stop").click()');
    await check(idle);
    await run("beginVoice()");
    await run("window.abortOld(); window.oldStart");
    await run('sky.invoke("settings")');
    await check('voice && stream && context?.state==="running"');
    await run('$("stop").click()');
    await check(idle);
    // Losing the microphone must also end sharing and leave typing usable.
    await run("beginVoice()");
    await run(`(async () => {
      const canvas = document.createElement("canvas");
      const screen = canvas.captureStream(1);
      const original = navigator.mediaDevices.getDisplayMedia;
      try {
        navigator.mediaDevices.getDisplayMedia = async () => screen;
        window.sharedTrack = screen.getVideoTracks()[0];
        canvas.getContext("2d").fillRect(0, 0, 10, 10);
        await capture();
      } finally {
        navigator.mediaDevices.getDisplayMedia = original;
      }
    })()`);
    await check('voice && display && window.sharedTrack.readyState==="live"');
    await run('stream.getAudioTracks()[0].dispatchEvent(new Event("ended"))');
    await notice("can’t hear you");
    await check(
      idle + ' && !display && window.sharedTrack.readyState === "ended"',
    );
    await send("label Hello");
    await waitForLabel("Hello");
    await check('!voice && !busy && said === "Done"');
    console.log("Lost microphone ends sharing and leaves typing available");
    // Exercise both Live sample rates through the actual renderer worklet.
    for (const sampleRate of [16000, 24000]) {
      rate = sampleRate;
      const block = new Promise((resolve) =>
        ipcMain.once("audio", (_, data) => resolve(data.byteLength)),
      );
      await run("beginVoice()");
      await check('voice && mode === "listening"');
      assert.equal(await block, (rate / 50) * 2);
      await run('$("stop").click()');
      await check(idle);
    }
    console.log("Live PCM rates and Stop passed");
    // Access that was taken away shows up when Settings opens again.
    if (process.platform === "darwin") {
      ipcMain.removeHandler("settings");
      ipcMain.handle("settings", async () => ({
        ...stored,
        permissions: {
          input: access.input ? "ready" : "allow",
          screen: "ready",
          mic: access.microphone === "denied" ? "settings" : "ready",
        },
      }));
      await run('openSettings("access")');
      await run('window.dispatchEvent(new Event("focus"))');
      await check('$("settings").querySelectorAll(".st.ok").length === 3');
      Object.assign(access, { input: false, microphone: "denied" });
      await run('window.dispatchEvent(new Event("focus"))');
      await check(
        '$("settings").querySelectorAll("button .st.no").length === 2',
      );
      await run("closeSettings()");
      console.log("Revoked access shows in Settings");
    }
    // The bar and its settings follow the language of the computer.
    for (const [locale, ask, language] of [
      ["ko-KR", "Opensky에 요청하세요…", "ko"],
      ["zh-Hans", translate("zh-Hans", "Ask Opensky…"), "zh-Hans"],
      ["zh-Hant", translate("zh-Hant", "Ask Opensky…"), "zh-Hant"],
    ]) {
      await run(
        `setUiLanguage("${locale}"); prefs.locale = "${locale}"; applyPrefs(prefs)`,
      );
      await check(
        `document.documentElement.lang === "${language}" && input.placeholder === ${JSON.stringify(ask)}`,
      );
      await run('openSettings("main")');
      await check(
        "panel.scrollWidth <= panel.clientWidth && !/Your AI|Ask before/.test(panel.innerText)",
      );
      await run("closeSettings()");
    }
    console.log("Korean and Chinese bar and settings passed");
    // Quit is in the menu. Only an entry the menu offers can do something.
    const { Presence, entries } = require("../app/presence");
    assert.equal(
      entries({ tr: (text) => text, keys: [], settings: true }).at(-1).id,
      "quit",
    );
    const quitting = new Promise((resolve) =>
      app.once("before-quit", (event) => {
        event.preventDefault();
        resolve();
      }),
    );
    const chosen = [];
    Presence.prototype.pick.call(
      {
        state: () => ({ tr: (text) => text, keys: [] }),
        choose: (id) => chosen.push(id),
      },
      "erase",
    );
    assert.deepEqual(chosen, []);
    app.quit();
    await quitting;
    console.log("Quit reaches app shutdown");
    app.exit(process.exitCode || 0);
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
