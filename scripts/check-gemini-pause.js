const { app, BrowserWindow, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
const delay = require("node:timers/promises").setTimeout;
const actions = process.argv.includes("--actions");
const tabs = process.argv.includes("--tabs") || actions;
const editor = process.argv.includes("--editor");
const snap = process.argv.includes("--snap");
require("electron").dialog.showErrorBox = (title, text) => {
  console.error(title, text);
  app.exit(1);
};
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-mic-test-"));
app.setPath("userData", dir);
app.setPath("pictures", dir);
fs.writeFileSync(path.join(dir, "jiwa-sound.txt"), "off");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("autoplay-policy", "no-user-gesture-required");
for (const k of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(k)) delete process.env[k];
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({
    provider: "gemini",
    models: { gemini: "gemini-4-live" },
    reviewMode: tabs || editor || snap ? "never" : "matters",
    localVoice: false,
    autoListen: false,
    spaceShortcuts: true,
    automaticUpdates: false,
  }),
);

process.env.GEMINI_API_KEY = "test-only";
const mod = require("../app/gemini");
const requests = [];
let checkChrome, outcome;
let client,
  blocks = 0;
mod.Gemini = class extends mod.Gemini {
  constructor(key, callbacks) {
    super(key, {
      ...callbacks,
      performDesktop: async (task) => {
        if (actions) {
          checkChrome();
          assert.ok(["target", "new_tab", "scroll"].includes(task.kind));
        }
        try {
          outcome = await callbacks.performDesktop(task);
        } catch (error) {
          console.error(task.kind, error.stack);
          throw error;
        }
        return outcome;
      },
      observe: undefined,
      act: async (steps) => {
        requests.push(steps);
        if (snap) {
          assert.equal(steps.length, 1);
          assert.ok(["snap_left", "snap_right"].includes(steps[0].action));
          checkSnap();
          outcome = await callbacks.act(steps);
          return outcome;
        }
        if (editor) {
          assert.equal(steps.length, 1);
          assert.ok(["open", "type"].includes(steps[0].action));
          return callbacks.act(steps);
        }
        if (tabs) {
          checkChrome();
          assert.deepEqual(
            steps.map((s) => s.action),
            ["close_tab"],
          );
          outcome = await callbacks.act(steps);
          return outcome;
        }
        if (steps.length === 1 && steps[0].action === "save_screenshot")
          return callbacks.act(steps);
        return "Done";
      },
    });
    client = this;
  }
  async connect() {
    this.screen = {
      previous: "data:image/jpeg;base64,Ymx1ZQ==",
      update: async () => "Ymx1ZQ==",
      close() {},
    };
  }
  audio() {
    this.streaming = true;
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
  throw Error("Timeout: " + fn + " blocks=" + blocks);
}
const sample = { pressed: false, count: 0, modifiers: false };
require("../app/native").spaceKey = () => ({ ...sample });
async function tapSpace() {
  sample.pressed = true;
  sample.count++;
  await delay(85);
  sample.pressed = false;
}
let checkSnap;
const editorTest = editor && require("./check-editor-task")(dir);
require("../app/main");
(async () => {
  const hub = await until(() => find("jiwa.html"));
  const bar = await until(() => find("bar.html"));
  const js = (s) => hub.webContents.executeJavaScript(s);
  await until(() =>
    js("document.getElementById('model').textContent.includes('Gemini')"),
  );
  await bar.webContents.executeJavaScript(
    `navigator.mediaDevices.getDisplayMedia=async()=>{
      const canvas=document.createElement('canvas');
      const ctx=canvas.getContext('2d');
      const stream=canvas.captureStream(12);
      const timer=setInterval(()=>{
        if(!stream.active) return clearInterval(timer);
        ctx.fillStyle='blue';
        ctx.fillRect(0,0,canvas.width,canvas.height);
      },65);
      return stream;
    };true`,
  );
  hub.show();
  hub.focus();
  await until(() => hub.isFocused());
  for (const enabled of [false, true]) {
    await js("document.getElementById('liveReplies').click()");
    await until(() =>
      js("pilot.send('state').then(d => d.liveReplies === " + enabled + ")"),
    );
  }
  console.log("Live reply mute and unmute verified");
  await js("document.getElementById('mic').click()");
  await until(() => blocks > 5);
  await tapSpace();
  await until(() => js("pilot.send('state').then(d=>d.muted)"));
  await delay(1200);
  const count = blocks;
  await delay(250);
  assert.equal(blocks, count, "Muting must stop live audio");
  await tapSpace();
  await until(() => blocks > count);
  assert.equal(await js("pilot.send('state').then(d=>d.muted)"), false);
  console.log("Space mutes and resumes the fake microphone");
  assert.equal(
    await js("pilot.send('state').then(d => d.voice && !d.startingMic)"),
    true,
  );

  const barJS = (x) => bar.webContents.executeJavaScript(x);
  if (snap) {
    await require("./check-paint-snap")(async (phase, phrase, check) => {
      checkSnap = check;
      outcome = null;
      await client.receive({ spoken: true, transcript: phrase });
      const request = { action: "snap_right", text: "Unsupported window name" };
      await client.receive({
        calls: [{ id: phase, name: "desktop", args: { steps: [request] } }],
      });
      console.log(phase, outcome);
      assert.equal(outcome, "Window on the " + phase);
    });
    await js("pilot.send('stop')");
    return app.exit(0);
  }
  if (editor) {
    await editorTest(client, requests);
    await js("pilot.send('stop')");
    return app.exit(0);
  }
  if (tabs) {
    hub.minimize();
    const driver = require("../app/native");
    const click = driver.click;
    driver.click = (...args) => {
      checkChrome();
      click(...args);
    };
    driver.key = () => {
      throw Error("Unexpected keyboard input");
    };
    if (actions) {
      const move = driver.move;
      const scroll = driver.scroll;
      let total = 0;
      driver.scroll = (dy) => {
        checkChrome();
        total += dy;
        return scroll(dy);
      };
      driver.move = (point) => {
        checkChrome();
        move(point);
      };
      const done = client.done;
      client.done = (text, ...rest) => {
        console.log("Local result", text);
        done(text, ...rest);
      };
      await require("./check-browser-tabs")(
        3,
        async (kind, check) => {
          checkChrome = check;
          outcome = null;
          const transcript =
            kind === "new_tab"
              ? "naya tab khol do"
              : kind === "scroll"
                ? "Scroll down karo."
                : "Test Connect par click karo";
          await client.receive({ spoken: true, transcript });
          await client.receive({ delta: "I did it", done: true });
          assert.ok(outcome, "No local action ran");
          if (kind === "scroll")
            assert.equal(total, 600, "One downward scroll expected");
          if (kind === "named_click" || kind === "scroll")
            assert.equal(outcome, "Done");
          if (kind === "new_tab") assert.equal(outcome, "New tab opened");
          return outcome;
        },
        true,
      );
      await js("pilot.send('stop')");
      return app.exit(0);
    }
    const phrases = {
      current: "ye tab band karo",
      "index:2": "close the second tab",
      "count:2": "do tabs band karo",
      others: "baaki sab tabs band kar do",
      all: "saare tabs band kar do",
    };
    await require("./check-browser-tabs")(16, async (text, check) => {
      checkChrome = check;
      outcome = null;
      await client.receive({ spoken: true, transcript: phrases[text] });
      await client.receive({
        calls: [
          {
            id: text,
            name: "desktop",
            args: { steps: [{ action: "press", text: "Ctrl+F4" }] },
          },
        ],
      });
      assert.match(outcome || "", /^Closed /);
      return outcome;
    });
    await js("pilot.send('stop')");
    console.log("Gemini transcript to real tab clicks passed.");
    return app.exit(0);
  }
  const originalInterrupt = client.interrupt.bind(client);
  client.interrupt = () => {
    console.log("Interruption", {
      barFocused: bar.isFocused(),
      typing: require("../app/native").typing(),
    });
    originalInterrupt();
  };
  await client.receive({ spoken: true, transcript: "test audio" });
  await client.receive({ audio: [Buffer.alloc(48000)] });
  await until(() =>
    barJS("replySources.size === 1 && context.state === 'running'"),
  );
  await until(() =>
    js("document.getElementById('hint').textContent.includes('test audio')"),
  );
  await js("pilot.send('state').then(paint)");
  assert.match(
    await js("document.getElementById('hint').textContent"),
    /test audio/,
  );
  await client.receive({ started: true });
  await until(() => barJS("replySources.size === 0"));
  console.log(
    "Live audio scheduled, transcript shown and playback interrupted.",
  );
  for (const name of ["chrome", "calculator"]) {
    await client.receive({ spoken: true, transcript: name + " khol lo" });
    await delay(550);
    assert.ok(client.turn, "Paused without a takeover: " + name);
    const step = require("../app/commands").local(name + " khol lo");
    assert.deepEqual(step, { action: "open", text: name });
    await client.receive({
      calls: [{ id: name, name: "desktop", args: { steps: [step] } }],
    });
    await client.receive({ done: true });
    if (client.turn) await client.receive({ done: true });
  }
  assert.equal(requests.length, 2);
  await client.receive({ spoken: true, transcript: "screenshot lo" });
  await client.receive({
    calls: [
      {
        id: "screen",
        name: "desktop",
        args: { steps: [{ action: "save_screenshot" }] },
      },
    ],
  });
  const saved = fs.readdirSync(path.join(dir, "Jiwa"));
  assert.equal(saved.length, 1);
  assert.ok(saved[0].endsWith(".png"));
  assert.equal(await js("pilot.send('state').then(d => d.taskFile)"), saved[0]);
  console.log("Voice to PNG and current file verified on a fake screen");
  await client.receive({ spoken: true, transcript: "open chrome" });
  await delay(100);
  bar.show();
  bar.focus();
  await until(() => barJS("!document.getElementById('carry').hidden"));
  await barJS("document.getElementById('carry').click()");
  await delay(300);
  assert.equal(await barJS("document.getElementById('carry').hidden"), true);
  assert.equal(bar.isFocused(), false);
  assert.equal(requests.length, 3);
  await js("pilot.send('stop')");
  console.log("Voice commands, deliberate pause and resume passed.");
  app.exit(0);
})().catch((e) => {
  console.error(e);
  app.exit(1);
});
