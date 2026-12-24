// Windows integration check. Two isolated Electron windows stand in for apps.
// Only their handles are eligible for switching. Never launch a real browser.
const { app, BrowserWindow, dialog } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const wait = require("node:timers/promises").setTimeout;
const ffi = require("koffi");
const folder = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-chain-"));
app.setPath("userData", folder);
fs.writeFileSync(path.join(folder, "jiwa-sound.txt"), "off");
fs.writeFileSync(
  path.join(folder, "preferences.json"),
  JSON.stringify({
    provider: "gemini",
    autoListen: false,
    automaticUpdates: false,
    reviewMode: "never",
  }),
);
for (const key of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(key)) delete process.env[key];
process.env.GEMINI_API_KEY = "test-only";
dialog.showErrorBox = (title, text) => {
  console.error(title, text);
  app.exit(1);
};
const windows = new Map();
require("../app/controls/front").windows = () => (handle) =>
  windows.get(String(ffi.address(handle)));
const launched = [];
const trace = [];
const cp = require("node:child_process");
const spawn = cp.spawn;
cp.spawn = (exe, ...args) => {
  if (/(?:chrome|notepad)(?:\.exe)?$/i.test(exe)) {
    launched.push(exe);
    throw Error("Unexpected new app");
  }
  return spawn(exe, ...args);
};
const find = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name),
  );
async function until(fn, label) {
  for (let i = 0; i < 90; i++) {
    const answer = await fn();
    if (answer) return answer;
    await wait(60);
  }
  throw Error("Timeout waiting for " + label);
}
async function mockWindow(name, title) {
  const win = new BrowserWindow({
    width: 440,
    height: 230,
    show: false,
    webPreferences: { sandbox: true },
  });
  await win.loadURL(
    "data:text/html," +
      encodeURIComponent(
        "<title>" + title + "</title><p>Jiwa offline focus test</p>",
      ),
  );
  const id = win.getNativeWindowHandle().readBigUInt64LE().toString();
  windows.set(id, { name, id: name + ".exe" });
  win.show();
  return win;
}
setTimeout(() => app.exit(2), 90000).unref();
require("../app/main");
(async () => {
  const hub = await until(() => find("jiwa.html"), "dashboard");
  const bar = await until(() => find("bar.html"), "bar");
  const emit = bar.webContents.send.bind(bar.webContents);
  bar.webContents.send = (topic, name, value, ...args) => {
    if (topic === "ui" && name === "end") trace.push({ result: value.text });
    return emit(topic, name, value, ...args);
  };
  const js = (s) => hub.webContents.executeJavaScript(s);
  await until(
    () =>
      js(
        "typeof pilot !== 'undefined' && !!document.getElementById('spaceShortcuts')",
      ),
    "controls",
  );
  const note = await mockWindow("notepad", "Jiwa offline check - Notepad");
  const video = await mockWindow(
    "chrome",
    "Jiwa offline check - YouTube - Google Chrome",
  );
  hub.show();
  hub.focus();
  await until(() => hub.isFocused(), "dashboard focus");
  const state = () => js("pilot.send('state')");
  for (const key of ["shareDesktop", "spaceShortcuts"]) {
    assert.equal((await state())[key], false);
    for (const value of [true, false]) {
      await js("document.getElementById('" + key + "').click()");
      await until(async () => (await state())[key] === value, key);
    }
  }
  console.log("Both shortcuts and desktop sharing require opt-in.");
  const events = [];
  const fg = () => String(require("../app/native").active());
  const id = (win) => win.getNativeWindowHandle().readBigUInt64LE().toString();
  note.on("focus", () => events.push("notepad"));
  video.on("focus", () => events.push("youtube"));
  note.minimize();
  video.focus();
  await wait(200);
  async function focusHub() {
    if (hub.isMinimized()) hub.restore();
    hub.show();
    hub.setAlwaysOnTop(true);
    hub.moveTop();
    hub.focus();
    await wait(450);
    // Windows may keep a new background process inactive. Simulate a
    // user activating only this test dashboard's non-interactive logo.
    if (fg() !== id(hub)) {
      const driver = require("../app/native");
      const { screen } = require("electron");
      const logo = await js(
        "document.querySelector('aside strong').getBoundingClientRect().toJSON()",
      );
      const bounds = hub.getContentBounds();
      const point = screen.dipToScreenPoint({
        x: Math.round(bounds.x + logo.x + logo.width / 2),
        y: Math.round(bounds.y + logo.y + logo.height / 2),
      });
      const original = screen.dipToScreenPoint(screen.getCursorScreenPoint());
      const safe = () =>
        String(driver.pointerWindow(point)) === id(hub) &&
        !driver.pressing() &&
        !driver.typing();
      const here = () => {
        const pos = screen.dipToScreenPoint(screen.getCursorScreenPoint());
        return pos.x === point.x && pos.y === point.y;
      };
      if (safe()) {
        driver.move(point);
        if (here() && safe()) driver.click(point, "left", 1);
        if (here() && safe()) driver.move(original);
      }
    }
    hub.setAlwaysOnTop(false);
    await until(
      () => hub.isFocused() && fg() === id(hub),
      "test dashboard foreground",
    );
    await wait(150);
    assert.equal(fg(), id(hub));
    events.length = 0;
  }
  await focusHub();
  await js(
    "window.log=[];pilot.watch(({kind,text})=>window.log.push([kind,text]));true",
  );
  const send = async (text) => {
    const response = await js(
      "pilot.send('send'," + JSON.stringify(text) + ")",
    );
    const { active, planProgress } = await state();
    trace.push({
      text,
      response,
      active,
      plan: planProgress?.outcome,
      events: [...events],
      updates: await js("window.log.splice(0)"),
    });
    return response;
  };
  await send("Notepad kholo aur Chrome kholo");
  await until(
    () =>
      events.indexOf("notepad") >= 0 &&
      events.lastIndexOf("youtube") > events.indexOf("notepad"),
    "ordered focus",
  );
  await until(async () => !(await state()).active, "chain end");
  assert.ok(!note.isMinimized() && video.isFocused());
  assert.equal(fg(), id(video));
  console.log("Minimized window restored and both app steps ran in order.");
  note.focus();
  await until(() => note.isFocused(), "note");
  await send("YouTube kholo");
  assert.ok(video.isFocused());
  assert.deepEqual(launched, []);
  console.log("Existing YouTube window reused without opening a new tab.");
  // send resolves after the complete plan. Submit the second command
  // while it is running, then verify every focus transition in order.
  await focusHub();
  const first = send("Notepad kholo aur Chrome kholo");
  await until(async () => (await state()).planProgress?.running, "active plan");
  await send("phir Notepad kholo");
  await first;
  await until(
    () => events.includes("youtube") && fg() === id(note),
    "queued follow-up",
  );
  await until(async () => !(await state()).active, "follow-up completion");
  assert.deepEqual(
    events.filter((name, i) => !i || name !== events[i - 1]),
    ["notepad", "youtube", "notepad"],
  );
  console.log("A queued follow-up ran after the existing chain.");
  await focusHub();
  const second = send("Notepad kholo aur Chrome kholo");
  await until(() => events.includes("notepad"), "first step before stop");
  assert.ok(note.isFocused());
  const count = events.length;
  await js("pilot.send('stop')");
  await second;
  await wait(800);
  assert.ok(!events.includes("youtube"));
  assert.equal(events.length, count);
  assert.deepEqual(launched, []);
  console.log("Stop between steps cancels the queued command.");
  app.exit(0);
})().catch((error) => {
  console.log(JSON.stringify(trace));
  console.error(error);
  app.exit(1);
});
