// Opt-in synthetic integration check. No Electron, real desktop, mic or input driver.
const { Gemini } = require("../app/gemini");
const { defaults } = require("../app/providers");
const speech = require("./synthetic-speech");
const fs = require("node:fs");
const path = require("node:path");

const prompt =
  "Display a label at the center of my screen. Set the label text to the background color you see now.";
async function check(key, route, spoken = process.platform === "darwin") {
  const provider = route === "openrouter" ? "routerlive" : "gemini";
  const model = defaults[provider];
  if (!key)
    throw Error(
      "Set " +
        (route === "openrouter" ? "OPENROUTER_API_KEY" : "GEMINI_API_KEY") +
        " to run the live test.",
    );
  const frame = (color) =>
    "data:image/jpeg;base64," +
    fs
      .readFileSync(path.join(__dirname, "../test/fixtures/" + color + ".jpg"))
      .toString("base64");
  const blue = frame("blue"),
    red = frame("red");
  let image = blue,
    callTime,
    endTime,
    cost = 0,
    timer,
    tick;
  let finish, fail;
  const result = new Promise((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  const bot = new Gemini(key, {
    provider,
    model,
    preferences: "",
    frame: async () => image,
    arm() {},
    cancel() {},
    status() {},
    error: (msg) => fail(Error(msg)),
    cost: (usd) => (cost = usd),
    act: async (steps) => {
      if (callTime) throw Error("Unexpected second action.");
      callTime = performance.now();
      if (
        steps.length !== 1 ||
        steps[0].action !== "label" ||
        !/red/i.test(steps[0].text)
      )
        throw Error("Expected a red label, got " + JSON.stringify(steps));
      console.log(
        "Correct simulated action in",
        Math.round(callTime - endTime),
        "ms after",
        spoken ? "the speech clip" : "the typed prompt",
      );
      return "The label was displayed. The task is complete. Reply only Done.";
    },
    done: (msg) =>
      callTime ? finish(msg) : fail(Error("No label requested. " + msg)),
  });
  try {
    const audio = spoken ? speech(bot.rate, prompt) : null;
    const connecting = performance.now();
    await bot.voiceReady();
    console.log(
      model,
      "ready in",
      Math.round(performance.now() - connecting),
      "ms",
    );
    timer = setTimeout(() => fail(Error("Test timeout")), 22000);
    if (audio) {
      let offset = 0;
      const size = bot.rate / 25;
      const silence = Buffer.alloc(size);
      tick = setInterval(() => {
        if (offset >= audio.length / 2) image = red;
        const block = audio.subarray(offset, offset + size);
        bot.audio(block.length === size ? block : silence);
        offset += size;
        if (!endTime && offset >= audio.length) endTime = performance.now();
      }, 20);
    } else {
      image = red;
      endTime = performance.now();
      await bot.ask(prompt);
    }
    const reply = await result;
    console.log("Tool follow-up:", reply);
    if (cost) console.log("Latest reported session cost in USD", cost);
  } finally {
    clearTimeout(timer);
    clearInterval(tick);
    bot.close();
  }
}
if (require.main === module) {
  const router = process.argv.includes("--openrouter");
  check(
    router ? process.env.OPENROUTER_API_KEY : process.env.GEMINI_API_KEY,
    router ? "openrouter" : "google",
    process.platform === "darwin" && !process.argv.includes("--text"),
  ).catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
}
module.exports = check;
