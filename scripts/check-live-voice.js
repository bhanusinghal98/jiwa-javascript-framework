// Opt-in Windows integration test. Only synthetic speech and a test JPEG
// go to Gemini. The action callback is a recorder with no desktop access.
const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { setTimeout: wait } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");
const { readKey, defaults } = require("../app/providers");
const profile = path.join(app.getPath("appData"), "Jiwa");
const saved = process.argv.includes("--use-jiwa-connection");
if (saved) app.setPath("userData", profile);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-gpu-shader-disk-cache");
const { isLoud } = require("../app/speech");

function clip(text) {
  const script = `
    $ErrorActionPreference = "Stop"
    Add-Type -AssemblyName System.Speech
    $tts = [System.Speech.Synthesis.SpeechSynthesizer]::new()
    $memory = [IO.MemoryStream]::new()
    $format = [System.Speech.AudioFormat.SpeechAudioFormatInfo]::new(16000,16,1)
    try {
      $tts.SetOutputToAudioStream($memory,$format)
      $tts.Speak([Console]::In.ReadToEnd())
      $tts.SetOutputToNull()
      [Console]::Write([Convert]::ToBase64String($memory.ToArray()))
    } finally { $tts.Dispose(); $memory.Dispose() }
  `;
  const raw = execFileSync(
    path.join(
      process.env.SystemRoot,
      "System32/WindowsPowerShell/v1.0/powershell.exe",
    ),
    ["-NoProfile", "-NonInteractive", "-Command", script],
    {
      input: text,
      windowsHide: true,
      timeout: 12000,
      maxBuffer: 1024 * 1024,
      env: {
        SystemRoot: process.env.SystemRoot,
        TEMP: process.env.TEMP,
        USERPROFILE: process.env.USERPROFILE,
        APPDATA: process.env.APPDATA,
        LOCALAPPDATA: process.env.LOCALAPPDATA,
      },
    },
  );
  const audio = Buffer.from(raw.toString(), "base64");
  if (audio.length < 6400) throw Error("Empty synthetic audio");
  return Buffer.concat([Buffer.alloc(9600), audio]);
}
async function run() {
  const prompts = process.argv.includes("--hinglish")
    ? [
        ["Chrome kholo.", "open", "chrome"],
        ["Chrome band kar de.", "close_window", "chrome"],
        ["Scroll down karo.", "scroll"],
      ]
    : [
        ["Open Google Chrome.", "open", "chrome"],
        ["Close Google Chrome.", "close_window", "chrome"],
        ["Scroll down.", "scroll"],
        ["What color is the screen? Answer in one word.", "red"],
      ];
  const cases = prompts.map(([prompt, ...expected]) => [
    clip(prompt),
    ...expected,
  ]);
  const config = saved
    ? JSON.parse(
        fs.readFileSync(path.join(profile, "preferences.json"), "utf8"),
      )
    : {};
  const key = readKey("gemini", config, safeStorage, saved ? {} : process.env);
  const frame =
    "data:image/jpeg;base64," +
    fs
      .readFileSync(path.resolve(__dirname, "../test/fixtures/red.jpg"))
      .toString("base64");
  let finished, failure, actions, reply, offset, audio;
  let audioChunks = 0,
    transcripts = 0,
    audible = false,
    chimes = 0;
  const bot = new Gemini(key, {
    provider: "gemini",
    model: config.models?.gemini || defaults.gemini,
    preferences: "",
    frame: async () => frame,
    arm() {},
    cancel() {},
    status() {},
    playAudio(chunk) {
      audioChunks++;
      if (isLoud(chunk)) audible = true;
    },
    heard(text) {
      if (process.argv.includes("--trace-synthetic"))
        console.log("Test speech", text);
      transcripts++;
    },
    acknowledge() {
      chimes++;
    },
    missed() {
      finished = true;
    },
    act: async (steps) => {
      actions.push(...steps);
      return "Simulated action complete. Reply briefly.";
    },
    done: (msg) => {
      if (msg !== "Listening…") {
        finished = true;
        reply = msg;
      }
    },
    error: (msg) => {
      failure = msg;
    },
  });
  let tick,
    passed = 0;
  try {
    await bot.voiceReady();
    console.log("Connected", bot.model);
    const silence = Buffer.alloc(640);
    tick = setInterval(() => {
      const block = audio?.subarray(offset, offset + 640);
      bot.audio(block?.length === 640 ? block : silence);
      offset += 640;
    }, 20);
    for (const [data, action, target] of cases) {
      actions = [];
      finished = false;
      reply = "";
      offset = 0;
      transcripts = audioChunks = chimes = 0;
      audible = false;
      audio = data;
      const start = Date.now();
      while (!finished && !failure && Date.now() - start < 14500)
        await wait(60);
      if (failure) throw Error(failure);
      const ok =
        finished &&
        transcripts > 0 &&
        (audible || chimes === 1) &&
        (action === "red"
          ? audible && /\bred\b/i.test(reply) && !actions.length
          : actions.length === 1 &&
            actions[0].action === action &&
            (action !== "scroll" || actions[0].dy > 0) &&
            (!target || actions[0].text === target));
      if (ok) passed++;
      console.log({
        expected: action,
        ok,
        finished,
        transcripts,
        audioChunks,
        audible,
        chimes,
        actions: actions.map((s) => s.action),
        ms: Date.now() - start,
      });
      if (!finished) break;
      await wait(900);
    }
    console.log("Voice checks passed", passed, "/", cases.length);
    return passed === cases.length;
  } finally {
    clearInterval(tick);
    bot.close();
  }
}
app
  .whenReady()
  .then(run)
  .then((ok) => app.exit(ok ? 0 : 1))
  .catch((e) => {
    console.error(
      /^(Gemini Live|Check your API key|Could not resolve|Add a Google Gemini)/.test(
        e.message,
      )
        ? e.message
        : "Could not initialize the synthetic voice test (" +
            (e.code || e.name) +
            ").",
    );
    app.exit(1);
  });
