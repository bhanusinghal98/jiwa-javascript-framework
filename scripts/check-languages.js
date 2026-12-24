// Non-interactive macOS fixture. Only synthesized clips are sent to loopback.
// Does not load a vision model, capture the screen or execute desktop actions.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isDeepStrictEqual } = require("node:util");
const { transcribe, ready } = require("../app/local-services");
const { local } = require("../app/commands");

const samples = [
  ["fr", "Thomas", "Fais défiler vers le bas"],
  ["de", "Anna", "Öffne den Taschenrechner"],
  ["es", "Mónica", "Abre la calculadora"],
  ["ar", "Majed", "افتح الآلة الحاسبة"],
  ["zh-Hans", "Tingting", "打开计算器"],
  ["ja", "Kyoko", "電卓を開いて"],
  ["hi", "Lekha", "कैलकुलेटर खोलो"],
  ["ru", "Milena", "Открой калькулятор"],
  ["en", "Karen", "Scroll down"],
  ["tr", "Yelda", "Hesap makinesini aç"],
  ["ko", "Yuna", "계산기 열어 줘"],
  ["pt", "Luciana", "Abra a calculadora"],
];

function clip(folder, voice, words) {
  const src = path.join(folder, "input.aiff"),
    dest = path.join(folder, "clip.wav");
  execFileSync("say", ["-v", voice, "-o", src, words]);
  execFileSync("ffmpeg", [
    "-nostdin",
    "-loglevel",
    "error",
    "-y",
    "-i",
    src,
    "-af",
    "adelay=130:all=1,apad=pad_dur=0.35",
    "-ac",
    "1",
    "-ar",
    "16000",
    dest,
  ]);
  return "data:audio/wav;base64," + fs.readFileSync(dest).toString("base64");
}

async function measure(clips) {
  const { signal } = new AbortController();
  const results = [];
  // Warm up model initialization before timing. Interleave languages.
  await transcribe(clips[0].audio, fetch, signal, clips[0].id);
  for (let run = 1; run <= 3; run++) {
    for (const { id, command, audio } of clips) {
      const expected = local(command, id);
      if (!expected) throw Error("Missing phrase: " + command);
      const start = performance.now();
      const text = await transcribe(audio, fetch, signal, id);
      const step = local(text, id);
      results.push({
        run,
        id,
        ms: Math.round(performance.now() - start),
        text,
        result: !step
          ? "miss"
          : isDeepStrictEqual(step, expected)
            ? "match"
            : "wrong action",
      });
    }
  }
  return results;
}
async function main() {
  if (process.platform !== "darwin")
    throw Error("This fixture uses macOS speech synthesis.");
  await ready("whisper");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-languages-"));
  try {
    const clips = samples.map(([id, voice, command]) => ({
      id,
      command,
      audio: clip(dir, voice, command),
    }));
    const results = { primary: await measure(clips) };
    // Keep the audio samples identical when comparing a second local server.
    if (process.env.OPENSKY_COMPARE_WHISPER_PORT) {
      process.env.OPENSKY_WHISPER_PORT =
        process.env.OPENSKY_COMPARE_WHISPER_PORT;
      await ready("whisper");
      results.comparison = await measure(clips);
    }
    console.log(JSON.stringify(results, null, 2));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
