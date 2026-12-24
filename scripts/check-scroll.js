// Opt-in. Replay speech at real speed and scroll an offscreen document.
// Nothing reads the microphone, captures the desktop or sends OS input.
const { app, BrowserWindow } = require("electron");
const { mkdtempSync, rmSync, readFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const { Subscription, Server } = require("../app/codex");
const LocalVision = require("../app/local-vision");
const { endpoint } = require("../app/local-services");
const { isLoud } = require("../app/speech");
const speech = require("./synthetic-speech");

const profile = mkdtempSync(join(tmpdir(), "opensky-scroll-"));
app.setPath("userData", profile);
app.dock?.hide();
app.commandLine.appendSwitch("force-device-scale-factor", "1");
const now = () => performance.now();
const report = (row) => console.log(JSON.stringify(row));
const chat = process.argv.includes("--chatgpt");
const model = "gpt-6.1-terra";
const rate = 16000;
const block = 640;
const rounds = 10;

function clip(direction) {
  const path = process.env.OPENSKY_TEST_CLIPS;
  if (!path && process.platform !== "darwin")
    throw Error(
      "Set OPENSKY_TEST_CLIPS to the folder with down.pcm and up.pcm.",
    );
  const pcm = path
    ? readFileSync(join(path, direction + ".pcm"))
    : speech(rate, "Scroll " + direction + ".", "Samantha");
  if (pcm.length > 500 * block || pcm.length % 2)
    throw Error("Expected up to ten seconds of mono PCM16.");
  const frames = [];
  for (let i = 0; i < pcm.length; i += block) {
    const data = Buffer.alloc(block);
    pcm.copy(data, 0, i, i + block);
    frames.push(data);
  }
  const last = frames.findLastIndex(isLoud);
  if (last < 0) throw Error("No speech in " + direction + " clip.");
  return { direction, frames, last };
}

// A signed-in run exercises real account discovery and session setup.
// Fail closed if an unrecognized command would start a remote turn.
class NoTurns extends Server {
  async request(method, params) {
    if (method === "turn/start") throw Error("Unexpected model turn");
    return super.request(method, params);
  }
}

async function run(web) {
  web.setFrameRate(60);
  const page = `<!doctype html><style>body{margin:0}div{height:560px}
    div:first-child{background:red}div:nth-child(2){background:lime}
    div:last-child{background:blue}</style><body><div>Top</div><div>Middle</div><div>Bottom</div></body>`;
  await web.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(page));
  const clips = [clip("down"), clip("up")];
  let trial;
  const request = async (url, options) => {
    const base = endpoint("whisper");
    if (url === base + "/health") return fetch(url, options);
    if (url !== base + "/inference") throw Error("Expected local Whisper only");
    trial.whisper ??= now();
    return fetch(url, options);
  };
  const callbacks = {
    provider: chat ? "chatgpt" : "ollama",
    model: chat ? model : "unused",
    localVoice: true,
    language: "en",
    request,
    arm() {},
    prepare() {},
    status() {},
    cancel() {},
    error(message) {
      if (trial) trial.error = message;
    },
    done() {
      if (trial && !trial.action) trial.error = "No scroll";
    },
    async frame() {
      throw Error("Unexpected screenshot request");
    },
    async act(steps, local) {
      const step = steps[0];
      if (
        !local ||
        steps.length !== 1 ||
        step.action !== "scroll" ||
        step.dy !== (trial.down ? 600 : -600) ||
        !trial.base ||
        trial.action
      )
        throw Error("Unexpected, premature or duplicate action");
      trial.action = now();
      web.sendInputEvent({
        type: "mouseWheel",
        x: 195,
        y: 120,
        deltaX: 0,
        deltaY: -step.dy,
        canScroll: true,
        hasPreciseScrollingDeltas: true,
      });
    },
  };
  const client = chat
    ? new Subscription(null, callbacks, NoTurns)
    : new LocalVision(null, callbacks, request);
  try {
    await client.voiceReady();
    report({
      connection: chat ? "chatgpt" : "local",
      selectedModel: chat ? model : null,
      platform: process.platform,
      arch: process.arch,
      electron: process.versions.electron,
      audio: process.env.OPENSKY_TEST_CLIPS ? "PCM16" : "Samantha",
      rate,
      rounds,
    });
    // The document starts on green. The first blue pixel near the bottom
    // confirms a downward scroll. A red pixel near the top confirms "up".
    web.on("paint", (_, rect, image) => {
      if (!trial?.action || trial.paint) return;
      const at = now();
      const { width, height } = image.getSize();
      const y = trial.down ? height - 16 : 16;
      const pos = (Math.floor(width / 2) + width * y) * 4;
      const pixels = image.toBitmap();
      if (pixels[pos + (trial.down ? 0 : 2)] > 222 && pixels[pos + 1] < 30)
        trial.paint = at;
    });
    for (let i = 0; i <= rounds; i++) {
      const { direction, frames, last } = clips[i ? (i - 1) % 2 : 0];
      trial = { down: direction === "down" };
      await web.executeJavaScript("scrollTo(0,560)");
      await wait(130);
      const beforeY = await web.executeJavaScript("scrollY");
      if (beforeY !== 560) throw Error("Could not reset the test page");
      const start = now();
      for (let j = 0; j <= last + client.speech.pauseBlocks; j++) {
        await wait(Math.max(0, start + 20 * (j + 1) - now()));
        if (j === last) trial.base = now();
        client.audio(frames[j] ?? Buffer.alloc(block));
      }
      while (!trial.paint && !trial.error && now() - trial.base < 5000)
        await wait(4);
      const afterY = await web.executeJavaScript("scrollY");
      const ms = (t) =>
        t == null ? null : Math.round((t - trial.base) * 10) / 10;
      const ok =
        !!trial.paint &&
        !trial.error &&
        (trial.down ? afterY > beforeY : afterY < beforeY);
      report({
        trial: i,
        warmup: i === 0,
        direction,
        whisperMs: ms(trial.whisper),
        actionMs: ms(trial.action),
        paintMs: ms(trial.paint),
        beforeY,
        afterY,
        ok,
      });
      if (!ok)
        throw Error(
          trial.error || "Scroll did not paint in the expected direction",
        );
    }
  } finally {
    client.close();
  }
}

async function main() {
  const win = new BrowserWindow({
    width: 500,
    height: 352,
    show: false,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  try {
    await run(win.webContents);
  } finally {
    win.destroy();
  }
}
app
  .whenReady()
  .then(main)
  .then(
    () => app.exit(0),
    (e) => {
      console.error(e.message);
      app.exit(1);
    },
  );
process.on("exit", () =>
  rmSync(profile, { recursive: true, force: true, maxRetries: 2 }),
);
