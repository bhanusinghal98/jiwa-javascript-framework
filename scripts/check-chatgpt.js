// Opt-in live check. Only send the bundled app icon and a fixed question.
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const dir = fs.mkdtempSync(
  path.join(require("node:os").tmpdir(), "opensky-live-"),
);
app.setPath("userData", dir);
delete process.env.OPENAI_API_KEY;
delete process.env.AI_GATEWAY_API_KEY;
delete process.env.OPENROUTER_API_KEY;
delete process.env.GEMINI_API_KEY;
// Disable the direct grim path too. This test must never share the real desktop.
delete process.env.HYPRLAND_INSTANCE_SIGNATURE;
process.on("uncaughtException", (e) => {
  console.error(e);
  process.exit(1);
});
fs.writeFileSync(
  path.join(dir, "preferences.json"),
  JSON.stringify({
    onboarded: true,
    provider: "chatgpt",
    model: "gpt-6.1-terra",
    voice: false,
  }),
);
require("../app/main");
app
  .whenReady()
  .then(async () => {
    await wait(850);
    const bar = BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith("bar.html"),
    );
    const run = (code) => bar.webContents.executeJavaScript(code);
    const models = await run('sky.invoke("models")');
    assert(models.length, "Sign in to ChatGPT in Opensky or Codex first");
    const { id } = models.find((m) => m.id === "gpt-6.1-terra") || models[0];
    await run(
      `sky.invoke("connect", { connection: "chatgpt", model: ${JSON.stringify(id)} })`,
    );
    console.log("Detected signed-in ChatGPT", id);
    const image =
      "data:image/png;base64," +
      fs
        .readFileSync(path.join(__dirname, "../assets/icon.png"))
        .toString("base64");
    await run(
      `navigator.mediaDevices.getDisplayMedia=()=>Promise.reject(Error('Real capture disabled'));media=async()=>"${image}";0`,
    );
    await run(
      "sky.send('command','Name the dominant color of this icon in one word. Do not act.')",
    );
    for (let i = 0; i < 250; i++) {
      await wait(100);
      const answer = await run('$("sheet").innerText');
      if (/blue/i.test(answer)) {
        console.log("Received correct icon color");
        await run("sky.send('stop')");
        await wait(100);
        app.quit();
        return;
      }
      if (answer && (await run('mode === "idle"'))) throw Error(answer);
    }
    throw Error("Timed out");
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
