// Walk through first-run setup in the real windows. The microphone, the key
// check and every permission are simulated. No page or settings app opens.
const assert = require("node:assert/strict");
const { BrowserWindow, app, ipcMain, shell } = require("electron");
const { setTimeout: wait } = require("node:timers/promises");

module.exports = async function checkSetup({
  bar,
  access,
  until,
  keys,
  store,
}) {
  const mac = process.platform === "darwin";
  const find = (name) =>
    BrowserWindow.getAllWindows().find(
      (w) =>
        !w.isDestroyed() && w.webContents.getURL().endsWith(`/${name}.html`),
    );
  await until(() => find("setup")?.isVisible(), "the setup window");
  const win = find("setup");
  const run = (code) => win.webContents.executeJavaScript(code, true);
  const sees = (code) => until(() => run(code), code);
  const title = (text) =>
    sees(`view.querySelector("h1")?.textContent === ${JSON.stringify(text)}`);
  const next = () => run('$("next").click()');
  assert(!bar.isVisible(), "The bar must wait until setup is done");
  assert(
    await run(
      "typeof require === 'undefined' && typeof process === 'undefined' && typeof ipcRenderer === 'undefined'",
    ),
    "Setup must not expose Node or raw IPC",
  );
  await title("Your computer, by voice");
  assert(await run("document.body.scrollWidth <= innerWidth"));
  // Opening Opensky again leads back here, not to a bar that can't do much.
  app.emit("second-instance", {}, ["opensky"], "", { waylandOnly: false });
  assert(win.isVisible() && !bar.isVisible());

  // Only setup's own page can move it, start listening or draw the guide.
  const foreign = {
    sender: bar.webContents,
    senderFrame: bar.webContents.mainFrame,
  };
  for (const [name, value] of [
    ["step", "practice"],
    ["guide", { title: "Fake", text: "" }],
    ["close"],
    ["drag"],
  ])
    ipcMain.emit("setup:" + name, foreign, value);
  assert(win.isVisible() && !find("coach"));
  assert.equal(await run("step"), "welcome");

  // Voice. A “no” keeps typing available and never traps anyone.
  await next();
  if (process.platform === "linux") {
    await title("Voice needs one more step");
    await next();
  } else {
    await title("Let Opensky hear you");
    if (mac) {
      access.refuse = true;
      await next();
      await title("The microphone is off");
      access.refuse = false;
    }
    await run('view.querySelector(".foot .link").click()');
  }
  await title("Choose your AI");
  assert.equal(await run("prefs.voice"), false);

  // Every way in has its own screen, and each one leads back.
  for (const [step, text] of [
    ["key", "Paste your API key"],
    ["server", "Connect your own server"],
  ]) {
    await run(`go("${step}")`);
    await title(text);
    assert(await run('$("next").disabled'), "Nothing to check yet");
    await run('view.querySelector(".foot .rnd").click()');
    await title("Choose your AI");
  }
  // A key names its service, and is checked only with that one.
  await run('go("key")');
  const type = (value) =>
    run(
      `{const f=view.querySelector(".field");f.value=${JSON.stringify(value)};f.oninput()}`,
    );
  await type("no-such-key");
  await sees('view.textContent.includes("doesn’t recognize this key")');
  assert(await run('$("next").disabled'));
  await type("sk-or-v1-" + "0".repeat(64));
  await sees('view.querySelector(".tag").textContent === "OpenRouter"');
  assert.equal(await run('view.querySelector(".field").type'), "password");
  assert(
    await run('view.textContent.includes("Only ever sent to OpenRouter")'),
  );
  if (store.locked) {
    await next();
    await sees(
      'view.querySelector("[role=alert]")?.textContent.includes("Unlock the system key store")',
    );
    assert.equal(await run("prefs.configured"), false);
    assert.equal(keys.seen.length, 0, "A key that can't be kept isn't sent");
    store.locked = false;
  }
  keys.refuse = "OpenRouter didn’t accept this key.";
  await next();
  await sees('view.querySelector("[role=alert]")?.textContent.length > 0');
  assert.equal(await run("prefs.configured"), false);
  keys.refuse = "";
  await next();
  await sees('step !== "key"');
  assert.deepEqual(
    keys.seen.map(([id]) => id),
    ["openrouter", "openrouter"],
  );
  assert.equal(await run("prefs.provider"), "openrouter");
  assert(
    !(await run("JSON.stringify(prefs).includes('sk-or-v1')")),
    "The key must stay in the main process",
  );
  console.log("Setup recognizes a key, checks it and keeps it private");

  if (process.platform !== "win32") {
    await sees('step === "access"');
    // “Not now” explains what won't work and still offers the switch.
    await run('view.querySelector(".foot .link")?.click()');
    await sees(
      'step === "access" && !!view.querySelector(".foot .btn:last-child")',
    );
    Object.assign(access, { input: true, screen: "granted" });
    await run('go("access")');
    await run('sky.invoke("settings").then(p => { prefs = p; go("access") })');
    if (mac) {
      await title("You’re in control");
      await next();
    } else await run('go("shortcut")');
  }
  await sees('step === "shortcut"');
  // Tell a page that failed to load from one that loaded but never showed.
  let failed = "";
  let reached = "nothing was opened";
  app.once("browser-window-created", (_, { webContents }) => {
    reached = "a window was opened";
    webContents.once("did-start-loading", () => (reached = "it began loading"));
    webContents.once("dom-ready", () => (reached = "its page was read"));
    webContents.once("render-process-gone", (event, { reason }) => {
      failed = "Its process ended: " + reason;
    });
    webContents.once("did-fail-load", (event, code, text) => {
      failed = code + " " + text;
    });
  });
  await run('go("practice")');
  // Hosted Macs can take many seconds to start another window. Only the start
  // gets this long, and a panel that never arrives still fails.
  const opened = Date.now();
  while (!find("coach") || find("coach").webContents.isLoading()) {
    assert.equal(failed, "", "The practice panel failed to load");
    assert(
      Date.now() - opened < 30000,
      `The practice panel never loaded. Last seen: ${reached}`,
    );
    await wait(25);
  }
  if (Date.now() - opened > 2000)
    console.log("Practice panel took", Date.now() - opened, "ms to load");
  const coach = find("coach");
  await until(() => coach.isVisible(), "the practice panel to show");
  const guide = (code) => coach.webContents.executeJavaScript(code, true);
  await until(
    () => guide('document.body.innerText.includes("Turn on dark mode")'),
    "the first practice request",
  );
  assert(bar.isVisible(), "Practice uses the real bar");
  // A finished request moves the practice on. Nothing is sent to an AI here.
  await bar.webContents.executeJavaScript('sky.send("command","label Ready")');
  await until(
    () => guide('document.body.innerText.includes("Done")'),
    "the practice to notice a finished request",
  );
  await run('go("ready")');
  await title("Opensky is ready");
  await until(() => !find("coach"), "the practice panel to close");
  // Closing setup here must not start it again next time.
  assert.equal(
    (await run('sky.invoke("settings")')).onboarded,
    true,
    "Setup counts as finished once the practice starts",
  );
  await next();
  await until(() => !find("setup"), "setup to close");
  await until(() => bar.isVisible(), "the bar");
  assert.equal(shell.opened.length, 0, "Setup must not open a page by itself");
  console.log("Setup refusals, access, practice and finish passed");
};
