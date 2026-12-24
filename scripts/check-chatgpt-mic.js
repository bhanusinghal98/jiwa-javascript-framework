const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const delay = require("node:timers/promises").setTimeout;
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-mic-test-"));
app.setPath("userData", dir);
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
for (const k of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(k)) delete process.env[k];
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({
    provider: "chatgpt",
    models: { chatgpt: "gpt-6.2-sol" },
    localVoice: false,
    autoListen: false,
    automaticUpdates: false,
  }),
);
const codex = require("../app/codex");
const threads = [];
class Mock {
  async account() {
    return true;
  }
  async request(method, params) {
    if (method === "model/list")
      return {
        data: [
          { model: "gpt-6.2-sol", inputModalities: ["image", "text"] },
          {
            model: "gpt-6.3-astra",
            inputModalities: ["image", "text", "audio"],
          },
        ],
      };
    if (method === "thread/start") {
      threads.push(params.model);
      return { thread: { id: "test" } };
    }
    throw Error("Unexpected request " + method);
  }
  close() {}
}
let blocks = 0;
codex.Subscription = class extends codex.Subscription {
  constructor(key, cb) {
    super(key, cb, Mock);
  }
  audio(data) {
    assert.equal(data.byteLength, 960);
    blocks++;
  }
};
const find = (name) =>
  BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().endsWith(name),
  );
async function until(fn) {
  for (let i = 0; i < 100; i++) {
    const result = await fn();
    if (result) return result;
    await delay(100);
  }
  throw Error("Timeout: " + fn + " threads=" + threads + " blocks=" + blocks);
}
require("../app/main");
(async () => {
  const hub = await until(() => find("jiwa.html"));
  const bar = await until(() => find("bar.html"));
  const js = (s) => hub.webContents.executeJavaScript(s);
  await until(() => threads.length);
  await until(() => hub.isVisible() && js("!document.hidden"));
  await js(
    "document.querySelector('[data-tab=voice]').click(); document.getElementById('checkMic').click()",
  );
  await until(() => js("!document.getElementById('micLevel').hidden"));
  assert.equal(blocks, 0);
  await until(() => js("document.getElementById('micLevel').hidden"));
  assert.match(
    await js("document.getElementById('micResult').textContent"),
    /picking up sound/,
  );
  assert.equal(await js("document.getElementById('micLevel').hidden"), true);
  assert.equal(blocks, 0);
  await js("document.getElementById('checkMic').click()");
  await until(() => js("!document.getElementById('micLevel').hidden"));
  await js("document.querySelector('[data-tab=home]').click()");
  assert.equal(await js("document.getElementById('micLevel').hidden"), true);
  console.log("Local mic level, auto-stop and navigation cleanup passed");
  await bar.webContents.executeJavaScript(
    `navigator.mediaDevices.getDisplayMedia=async()=>document.createElement('canvas').captureStream(1);
     const openTestDevice = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
     window.attempts = 0;
     navigator.mediaDevices.getUserMedia=async options=>{
       if (++window.attempts === 1) throw new DOMException("busy", "NotReadableError");
       return openTestDevice(options);
     };true`,
  );
  await js("document.getElementById('mic').click()");
  await until(() => blocks > 5);
  assert.equal(await bar.webContents.executeJavaScript("window.attempts"), 2);
  assert.deepEqual(threads, ["gpt-6.2-sol", "gpt-6.3-astra"]);
  assert.equal(await js("pilot.send('state').then(s=>s.voice)"), true);
  await js("pilot.send('stop')");
  await until(async () => !(await js("pilot.send('state').then(s=>s.voice)")));
  assert.equal(await js("pilot.send('state').then(s=>s.model)"), "gpt-6.2-sol");
  console.log("Dashboard microphone passed", threads, blocks);
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
