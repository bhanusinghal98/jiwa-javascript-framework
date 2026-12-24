const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

test("Codex starts without any provider API key in its environment", (t) => {
  // Let command() find a placeholder CLI. spawn is replaced, so nothing runs.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-codex-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const keys = [
    "OPENAI_API_KEY",
    "CODEX_API_KEY",
    "OPENROUTER_API_KEY",
    "GEMINI_API_KEY",
    "AI_GATEWAY_API_KEY",
    "OPENSKY_CUSTOM_API_KEY",
    "DEEPSEEK_API_KEY",
    "Another_Api_Key",
  ];
  const saved = { ...process.env };
  for (const key of keys) process.env[key] = "sample-" + key;
  process.env.PATH = dir + path.delimiter + (saved.PATH || "");
  let env;
  const spawn = childProcess.spawn;
  childProcess.spawn = (_program, _args, options) => {
    env = options.env;
    const child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    return child;
  };
  t.after(() => {
    childProcess.spawn = spawn;
    for (const key of Object.keys(process.env))
      if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server } = require("../app/codex");
  new Server().close();
  assert.ok(env);
  for (const key of keys) assert.equal(env[key], undefined, key);
});
