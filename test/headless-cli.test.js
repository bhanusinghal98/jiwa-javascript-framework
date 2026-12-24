const Module = require("node:module");
const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setTimeout: delay } = require("node:timers/promises");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createRunner } = require("../app/headless/runner");
const { terminalApprover } = require("../app/headless/approve");
const { createScreen } = require("../app/headless/capture");
const { linux } = require("../app/linux");

// Record any attempt to load Electron before the CLI or a client is required.
const loaded = [];
const load = Module._load;
Module._load = function (request, ...rest) {
  if (request === "electron") loaded.push(request);
  return load.call(this, request, ...rest);
};
const {
  main,
  parse,
  selectProvider,
  providers,
} = require("../app/headless/cli");

test("the CLI and every model client load without Electron", () => {
  for (const id of Object.keys(providers))
    assert.equal(typeof providers[id].Client(), "function", id);
  assert.deepEqual(loaded, []);
});

test("arguments become options and one request", () => {
  assert.deepEqual(
    parse([
      "--provider",
      "ollama",
      "--model=qwen3-vl:2b-instruct",
      "--json",
      "--slow",
      "open",
      "the",
      "browser",
    ]),
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      json: true,
      slow: true,
      help: false,
      request: "open the browser",
    },
  );
  assert.equal(parse([]).request, "");
  assert.equal(parse(["--", "--json"]).request, "--json");
  assert.equal(parse(["-h"]).help, true);
  assert.throws(() => parse(["--dry-run"]), { exit: 2 });
  assert.throws(() => parse(["--model"]), { exit: 2 });
});

test("a provider comes from the environment in table order", () => {
  const both = { OPENROUTER_API_KEY: "sk-or-a", AI_GATEWAY_API_KEY: "vck_b" };
  const router = selectProvider({}, both);
  assert.equal(router.id, "openrouter");
  assert.equal(router.key, "sk-or-a");
  assert.equal(router.model, "openai/gpt-6.1-terra");
  const vercel = selectProvider({}, { AI_GATEWAY_API_KEY: "vck_b" });
  assert.equal(vercel.id, "vercel");
  assert.equal(vercel.model, "openai/gpt-6.1-terra");
  assert.equal(
    selectProvider({ provider: "vercel", model: "x/y" }, both).model,
    "x/y",
  );
});

test("a custom gateway needs a base URL and a model, and the key is optional", () => {
  const env = { OPENSKY_CUSTOM_BASE_URL: "http://127.0.0.1:8080/v1" };
  assert.throws(() => selectProvider({}, env), /Pass --model/);
  const custom = selectProvider({ model: "vision" }, env);
  assert.equal(custom.id, "custom");
  assert.equal(custom.key, "");
  assert.deepEqual(custom.options, { baseUrl: env.OPENSKY_CUSTOM_BASE_URL });
  const keyed = selectProvider(
    { model: "vision" },
    { ...env, OPENSKY_CUSTOM_API_KEY: "secret" },
  );
  assert.equal(keyed.key, "secret");
});

test("local providers are only used when chosen", () => {
  const ollama = selectProvider({ provider: "ollama" }, {});
  assert.equal(ollama.model, "qwen3-vl:2b-instruct");
  assert.equal(ollama.key, "");
  assert.equal(selectProvider({ provider: "chatgpt" }, {}).model, "");
  assert.throws(
    () => selectProvider({ provider: "openrouter" }, {}),
    /Set OPENROUTER_API_KEY to use openrouter\./,
  );
  assert.throws(
    () => selectProvider({ provider: "toString" }, {}),
    /Unknown provider toString/,
  );
});

test("without a key the error lists every variable and exits 2", async () => {
  const run = harness({ argv: ["hello"], env: {}, table: providers });
  assert.equal(await run.code, 2);
  assert.equal(run.stdout(), "");
  for (const name of [
    "OPENROUTER_API_KEY",
    "AI_GATEWAY_API_KEY",
    "OPENSKY_CUSTOM_BASE_URL",
    "OPENSKY_CUSTOM_API_KEY",
    "--provider ollama|chatgpt",
  ])
    assert.match(run.stderr(), new RegExp(name.replace("|", "\\|")));
});

test("built-in commands run without any provider configured", async () => {
  const oneShot = harness({
    argv: ["open", "the", "downloads", "folder"],
    env: {},
    table: providers,
  });
  assert.equal(await oneShot.code, 0);
  assert.deepEqual(oneShot.acts, [[{ action: "open", text: "downloads" }]]);
  const piped = harness({ env: {}, table: providers, stdin: "scroll down\n" });
  assert.equal(await piped.code, 0);
  assert.deepEqual(piped.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.doesNotMatch(piped.stderr(), /provider/);
  // Explicit options are still checked before anything runs.
  const unknown = harness({
    argv: ["--provider", "nope", "scroll", "down"],
    env: {},
    table: providers,
  });
  assert.equal(await unknown.code, 2);
  assert.deepEqual(unknown.acts, []);
});

test("help goes to stdout and exits 0", async () => {
  const run = harness({ argv: ["--help"] });
  assert.equal(await run.code, 0);
  assert.match(run.stdout(), /^Usage: opensky-cli/);
  assert.match(run.stdout(), /--provider <id>  fake/);
});

test("the answer goes to stdout and progress to stderr", async () => {
  const run = harness({
    argv: ["click", "the", "button"],
    async ask(client, text) {
      assert.equal(text, "click the button");
      assert.equal(client.key, "fake-key");
      assert.equal(client.model, "fake-model");
      client.arm();
      client.status("Looking…");
      assert.equal(await client.frame(), "data:image/jpeg;base64,AA==");
      client.status("Thinking…");
      client.status("The");
      client.status("The button");
      const result = await client.act([{ action: "click", x: 500, y: 500 }]);
      client.done("Clicked · " + result);
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stdout(), "Clicked · Executed\n");
  assert.equal(run.stderr(), "Looking…\nThinking…\nThe\nActing: click\n");
  assert.deepEqual(run.acts, [[{ action: "click", x: 500, y: 500 }]]);
});

test("model text can't send escape sequences to the terminal", async () => {
  const nasty = "ok\u001b[2J\u009b31m\u202edone";
  const ask = async (client) => {
    client.status(nasty);
    await client.act([{ action: "label", x: 1, y: 1, text: nasty }]);
    client.done("line one\n\tline two " + nasty);
  };
  const plain = harness({ argv: ["x"], ask });
  assert.equal(await plain.code, 0);
  const escaped = "ok\\u001b[2J\\u009b31m\\u202edone";
  assert.equal(plain.stdout(), "line one\n\tline two " + escaped + "\n");
  assert.equal(
    plain.stderr(),
    escaped + "\nActing: label\nMark: label “" + escaped + "” at 1, 1\n",
  );

  const json = harness({ argv: ["--json", "x"], ask });
  assert.equal(await json.code, 0);
  assert.doesNotMatch(json.stdout(), /[\u001b\u009b\u202e]/);
  const events = json.stdout().trim().split("\n").map(JSON.parse);
  assert.equal(events[0].text, nasty);
});

test("--json prints one event per line on stdout", async () => {
  const run = harness({
    argv: ["--json", "show", "me", "the", "target"],
    async ask(client) {
      client.status("Looking…");
      const steps = [{ action: "label", x: 10, y: 20, text: "Here" }];
      await client.act(steps);
      client.done("Marked");
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stderr(), "");
  assert.deepEqual(run.stdout().trim().split("\n").map(JSON.parse), [
    { type: "status", text: "Looking…" },
    {
      type: "action",
      steps: [{ action: "label", x: 10, y: 20, text: "Here" }],
    },
    { type: "mark", action: "label", x: 10, y: 20, text: "Here" },
    { type: "done", text: "Marked" },
  ]);
});

test("a failed request exits 1 with the message on stderr", async () => {
  const run = harness({
    argv: ["anything"],
    async ask(client) {
      client.fail("Check your Fake API key.");
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "");
  assert.equal(run.stderr(), "Check your Fake API key.\n");
});

test("--json reports errors as events", async () => {
  const run = harness({
    argv: ["--json", "anything"],
    async ask() {
      throw Error("Boom");
    },
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(JSON.parse(run.stdout()), {
    type: "error",
    message: "Boom",
  });
});

test("stdin runs one request per line and keeps going after a failure", async () => {
  const run = harness({
    stdin: "first\n\nsecond\nthird\n",
    async ask(client, text) {
      if (text === "second") return client.fail("Nope");
      client.done("ok " + text);
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "ok first\nok third\n");
  assert.equal(run.stderr(), "Nope\n");
  // A failed client closes itself, so the next request gets a fresh one.
  assert.equal(run.clients.length, 2);
  assert.equal(run.clients[0].closed, true);
});

test("stdin exits 0 when every request succeeds", async () => {
  const run = harness({
    stdin: "one\ntwo",
    async ask(client, text) {
      client.done(text);
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.stdout(), "one\ntwo\n");
  assert.equal(run.clients.length, 1);
});

test("stdin resets status deduplication after done and error", async () => {
  const run = harness({
    stdin: "first\nsecond\nthird\n",
    async ask(client, text) {
      if (text === "first") {
        client.status("Looking…");
        return client.done("ok first");
      }
      if (text === "second") {
        client.status("Looking…");
        return client.fail("Nope");
      }
      client.status("Looking… again");
      client.done("ok third");
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "ok first\nok third\n");
  assert.equal(run.stderr(), "Looking…\nLooking…\nNope\nLooking… again\n");
});

test("a built-in command runs without the model", async () => {
  const run = harness({ argv: ["scroll", "down"], ask: assert.fail });
  assert.equal(await run.code, 0);
  assert.deepEqual(run.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.equal(run.clients.length, 0);
  assert.equal(run.stdout(), "Executed\n");
});

test("workflow and number requests never reach the model", async () => {
  const reserved = [
    "run workflow find-text with sample",
    "save workflow {not json",
    "list workflows",
    "show numbers",
    "hide the numbers",
    "click 2",
    "click number banana",
    "click 99",
  ];
  const captures = [];
  const screen = {
    frame: async () => captures.push("frame"),
    crop: async () => captures.push("crop"),
  };
  for (const text of reserved) {
    const run = harness({ argv: [text], ask: assert.fail, screen });
    assert.equal(await run.code, 1, text);
    assert.equal(run.clients.length, 0, text);
    assert.deepEqual(run.acts, [], text);
    assert.match(run.stderr(), /need the desktop app/, text);
  }
  const run = harness({
    stdin: reserved.join("\n") + "\n",
    ask: assert.fail,
    screen,
  });
  assert.equal(await run.code, 1);
  assert.equal(run.clients.length, 0);
  assert.deepEqual(run.acts, []);
  assert.equal(run.stderr().split("\n").length, reserved.length + 1);
  assert.deepEqual(captures, []);
});

test("a reserved request clears the scroll that came before it", async () => {
  const run = harness({
    stdin: "scroll down\nshow numbers\na little more\n",
    async ask(client, text) {
      client.done("model " + text);
    },
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(run.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.equal(run.stdout(), "Executed\nmodel a little more\n");
});

test("Ctrl+C cancels a one-shot request, stops input and exits 130", async () => {
  let signal;
  const run = harness({
    argv: ["--json", "fill", "in", "the", "form"],
    act: (steps, options) => {
      signal = options.signal;
      return new Promise(() => {});
    },
    async ask(client) {
      client.arm();
      await client.act([{ action: "type", text: "a lot" }]);
      client.done("too late");
    },
  });
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
  assert.equal(signal.aborted, true);
  assert.equal(run.clients[0].interrupted, true);
  assert.equal(run.clients[0].closed, true);
  const events = run.stdout().trim().split("\n").map(JSON.parse);
  assert.deepEqual(events.at(-1), { type: "error", message: "Cancelled" });
});

// Runs one request and exits the way bin/opensky-cli.js does, on a fake macOS
// screen whose capture helper writes its file and then runs until stopped.
// Once cancelled, the helper keeps running until the parent sends "finish",
// so the parent can interrupt again during cleanup. Windows has no SIGINT
// to send, so there the parent asks over IPC and the CLI's handler runs.
// The model asks for a frame, or for a click that crops its target, and
// never answers. Inline, since node --test runs every file under test/.
const interruptible = (cli, capture) => `
const fs = require("node:fs");
const { main } = require(${JSON.stringify(cli)});
const { createScreen } = require(${JSON.stringify(capture)});
const mode = process.argv[1];
let finish;
process.on("message", (message) => {
  if (message === "interrupt") process.emit("SIGINT");
  if (message === "finish") finish();
});
const exec = (file, args, signal) => {
  fs.writeFileSync(args.at(-1), "placeholder");
  process.stderr.write("helper running\\n");
  return new Promise((resolve, reject) =>
    signal.addEventListener("abort", () => {
      finish = () => reject(Error("Cancelled"));
      process.stderr.write("helper stopping\\n");
    }),
  );
};
const native = {
  bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
  cursor: () => ({ x: 100, y: 100 }),
};
class Model {
  constructor(key, callbacks) {
    this.callbacks = callbacks;
  }
  async ask() {
    if (mode === "frame") await this.callbacks.frame();
    else await this.callbacks.act([{ action: "click", x: 500, y: 500 }]);
    await new Promise(() => {});
  }
  interrupt() {}
  close() {}
  fail() {}
}
main({
  argv: ["do", "it"],
  env: { OPENROUTER_API_KEY: "fake-key" },
  providers: { fake: { env: "OPENROUTER_API_KEY", Client: () => Model } },
  driver: { typing: () => false },
  createScreen: () => createScreen({ platform: "darwin", exec, native }),
}).then((code) => process.stdout.write("", () => process.exit(code)));
`;

test(
  "Ctrl+C during a capture removes its temporary files before exiting",
  { timeout: 30000 },
  async () => {
    const script = interruptible(
      require.resolve("../app/headless/cli"),
      require.resolve("../app/headless/capture"),
    );
    const send = (child, message) => child.send(message, () => {});
    const interrupt = (child) =>
      process.platform === "win32"
        ? send(child, "interrupt")
        : child.kill("SIGINT");
    // A second press while the capture is cleaned up must not cut it short.
    for (const mode of ["frame", "crop"])
      for (const presses of [1, 2]) {
        const label = mode + " × " + presses;
        const dir = fs.mkdtempSync(
          path.join(os.tmpdir(), "opensky-interrupt-"),
        );
        let child;
        try {
          child = spawn(process.execPath, ["-e", script, mode], {
            env: { ...process.env, TMPDIR: dir, TEMP: dir, TMP: dir },
            stdio: ["ignore", "ignore", "pipe", "ipc"],
          });
          child.on("error", () => {});
          const exited = once(child, "exit");
          let err = "";
          child.stderr.on("data", (chunk) => (err += chunk));
          const until = async (text) => {
            while (!err.includes(text) && child.exitCode === null)
              await delay(5);
            assert.match(err, new RegExp(text), label);
          };
          await until("helper running");
          assert.equal(fs.readdirSync(dir).length, 1, label);
          interrupt(child);
          await until("helper stopping");
          if (presses === 2) {
            interrupt(child);
            await delay(100);
          }
          send(child, "finish");
          const [code, signal] = await exited;
          assert.deepEqual([code, signal], [130, null], label);
          assert.deepEqual(fs.readdirSync(dir), [], label);
        } finally {
          child?.kill("SIGKILL");
          fs.rmSync(dir, { recursive: true, force: true });
        }
      }
  },
);

test("in stdin mode Ctrl+C cancels the current request and continues", async () => {
  const stdin = new PassThrough();
  const run = harness({
    stdin,
    async ask(client, text) {
      if (text !== "hang") client.done("ok " + text);
    },
  });
  stdin.write("hang\n");
  await delay(10);
  run.signals.emit("SIGINT");
  await delay(10);
  stdin.end("next\n");
  assert.equal(await run.code, 1);
  assert.equal(run.stdout(), "ok next\n");
  assert.equal(run.stderr(), "Cancelled\n");
});

test("a late capture failure from a cancelled request can't end the next one", async () => {
  const stdin = new PassThrough();
  const captures = [];
  const run = harness({
    stdin,
    screen: {
      frame: () => new Promise((resolve, reject) => captures.push(reject)),
    },
    async ask(client) {
      await client.frame();
    },
  });
  stdin.write("A\n");
  while (captures.length < 1) await delay(1);
  run.signals.emit("SIGINT");
  stdin.write("B\n");
  while (captures.length < 2) await delay(1);
  captures[0](Error("A's capture failed"));
  await delay(10);
  assert.equal(run.clients[0].closed, undefined);
  captures[1](Error("B's capture failed"));
  stdin.end();
  assert.equal(await run.code, 1);
  assert.equal(run.stderr(), "Cancelled\nB's capture failed\n");
  assert.equal(run.clients.length, 1);
});

test("a second Ctrl+C exits 130 even if another request started", async () => {
  const stdin = new PassThrough();
  const run = harness({ stdin, async ask() {} });
  stdin.write("hang\nhang again\nnever\n");
  await delay(10);
  run.signals.emit("SIGINT");
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
  assert.equal(run.clients[0].asked.length, 2);
  assert.equal(run.signals.listenerCount("SIGINT"), 0);
});

test("Ctrl+C while waiting for input exits 130", async () => {
  const run = harness({ stdin: new PassThrough(), ask: assert.fail });
  await delay(10);
  run.signals.emit("SIGINT");
  assert.equal(await run.code, 130);
});

test("moving the pointer while the model thinks pauses the request", async () => {
  let x = 100;
  const run = harness({
    argv: ["wait"],
    cursor: async () => ({ x: (x += 20), y: 100 }),
    async ask(client) {
      client.arm();
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stderr(), "Paused · You took control\n");
  assert.equal(run.clients[0].interrupted, true);
});

test("typing while the model thinks pauses the request", async () => {
  const run = harness({
    argv: ["wait"],
    typing: () => true,
    async ask(client) {
      client.arm();
    },
  });
  assert.equal(await run.code, 1);
  assert.equal(run.stderr(), "Paused · You took control\n");
});

test("--slow reaches the runner", async () => {
  const run = harness({
    argv: ["--slow", "x"],
    async ask(client) {
      client.done("ok");
    },
  });
  assert.equal(await run.code, 0);
  assert.equal(run.runnerOptions.slow, true);
});

// Linux types one code point at a time. Characters that reach the same
// window one after another are logged as one entry.
function typed(log, entry) {
  const last = log.at(-1);
  if (last?.[0] === "type" && last[2] === entry[2]) last[1] += entry[1];
  else log.push(entry);
}

// A real runner on a fake desk, so the log is every input that was sent.
function desk() {
  const log = [];
  let pointer = { x: 100, y: 100 };
  const driver = {
    typing: () => false,
    move: async (p) => log.push(["move", p.x, p.y]) && (pointer = p),
    click: async (p) => log.push(["click", p.x, p.y]),
    type: async (text) => typed(log, ["type", text]),
  };
  return {
    log,
    driver,
    cursor: async () => pointer,
    createRunner: (options) =>
      createRunner({ ...options, platform: "linux", delay: async () => {} }),
  };
}
const formFill = async (client) => {
  await client.act([
    { action: "move", x: 300, y: 300 },
    { action: "type", text: "hunter2" },
  ]);
  client.done("Filled");
};

test("without a terminal a guarded batch sends no input, whatever stdin says", async () => {
  const d = desk();
  const run = harness({
    ...d,
    stdin: "fill the form\ny\nyes\n",
    approve: terminalApprover({ open: () => null }),
    ask: formFill,
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(d.log, []);
  assert.equal(run.stdout(), "");
  assert.equal(
    run.stderr().match(/need approval in a terminal\. Nothing was sent/g)
      .length,
    3,
  );
});

test("the terminal approves a batch, and a wrong answer sends nothing", async () => {
  const answer = (text) => {
    const input = PassThrough.from([text]);
    const shown = [];
    return { shown, open: () => ({ input, write: (t) => shown.push(t) }) };
  };
  const yes = answer("4821\n");
  const d = desk();
  const run = harness({
    ...d,
    argv: ["--json", "fill", "the", "form"],
    approve: terminalApprover({ open: yes.open, code: () => "4821" }),
    ask: formFill,
  });
  assert.equal(await run.code, 0);
  assert.deepEqual(d.log, [
    ["move", 300, 300],
    ["type", "hunter2"],
  ]);
  // The prompt goes to the terminal, so stdout stays NDJSON.
  assert.match(yes.shown.join(""), /move at 30% across/);
  run.stdout().trim().split("\n").map(JSON.parse);

  const no = answer("y\n");
  const other = desk();
  const refused = harness({
    ...other,
    argv: ["fill", "the", "form"],
    approve: terminalApprover({ open: no.open, code: () => "4821" }),
    ask: formFill,
  });
  assert.equal(await refused.code, 1);
  assert.deepEqual(other.log, []);
  assert.equal(refused.stderr(), "Acting: move, type\nAction cancelled\n");
});

test("built-in commands and marks need no approval", async () => {
  const run = harness({
    argv: ["mark", "it"],
    async ask(client) {
      await client.act([{ action: "label", x: 1, y: 1, text: "Here" }]);
      client.done("ok");
    },
  });
  assert.equal(await run.code, 0);
  const builtIn = harness({ argv: ["scroll", "down"], ask: assert.fail });
  assert.equal(await builtIn.code, 0);
  assert.deepEqual([...run.approvals, ...builtIn.approvals], []);
});

test("provider keys are taken from the environment at startup", async () => {
  const env = {
    OPENROUTER_API_KEY: "fake-key",
    OpenAI_Api_Key: "dummy-openai",
    deepseek_api_key: "dummy-deepseek",
    OPENSKY_CUSTOM_API_KEY: "dummy-custom",
    PATH: "/usr/bin",
  };
  const run = harness({
    env,
    argv: ["x"],
    async ask(client) {
      assert.equal(client.key, "fake-key");
      // Gone before the session starts any helper.
      assert.deepEqual(env, { PATH: "/usr/bin" });
      client.done("ok");
    },
  });
  assert.equal(await run.code, 0);
  assert.deepEqual(env, { PATH: "/usr/bin" });
});

// A desk whose display, focus and target patch the test can change while
// the prompt is open, as a user switching to the terminal would.
function screenDesk() {
  const d = desk();
  const state = { bounds: { x: 0, y: 0, width: 1000, height: 1000 } };
  Object.assign(state, { focus: "editor", patch: "button" });
  d.driver.type = async (text) => {
    typed(d.log, ["type", text, state.focus]);
    if (state.typed) state.focus = state.typed;
  };
  return {
    ...d,
    state,
    screen: {
      bounds: async () => state.bounds,
      focus: async () => state.focus,
      crop: async () => state.patch,
    },
  };
}
function during(change) {
  const shown = [];
  return {
    shown,
    approve: async (steps) => {
      shown.push(steps);
      await change();
    },
  };
}
const model = (steps) => async (client) => {
  await client.act(steps);
  client.done("Done");
};

test("a model click is bound to where the pointer was before the prompt", async () => {
  const d = screenDesk();
  let pointer = { x: 100, y: 100 };
  d.cursor = async () => pointer;
  d.driver.move = async (p) => d.log.push(["move", p.x, p.y]) && (pointer = p);
  const review = during(() => (pointer = { x: 5000, y: 5000 }));
  const run = harness({
    ...d,
    ...review,
    argv: ["click", "it"],
    ask: model([{ action: "click" }]),
  });
  assert.equal(await run.code, 0);
  assert.deepEqual(review.shown, [[{ action: "click", x: 100, y: 100 }]]);
  assert.deepEqual(d.log, [
    ["move", 100, 100],
    ["click", 100, 100],
  ]);
});

test("a positionless click after a move in the same batch binds to the move target", async () => {
  const d = screenDesk();
  let pointer = { x: 100, y: 100 };
  d.cursor = async () => pointer;
  d.driver.move = async (p) => d.log.push(["move", p.x, p.y]) && (pointer = p);
  const review = during(() => {});
  const run = harness({
    ...d,
    ...review,
    argv: ["move", "and", "click"],
    ask: model([{ action: "move", x: 500, y: 500 }, { action: "click" }]),
  });
  assert.equal(await run.code, 0);
  assert.deepEqual(review.shown, [
    [
      { action: "move", x: 500, y: 500 },
      { action: "click", x: 500, y: 500 },
    ],
  ]);
  assert.deepEqual(d.log, [
    ["move", 500, 500],
    ["move", 500, 500],
    ["click", 500, 500],
  ]);

  // Works even when the pre-batch cursor started off the primary display.
  const offscreen = screenDesk();
  let offPointer = { x: -200, y: 100 };
  offscreen.cursor = async () => offPointer;
  offscreen.driver.move = async (p) =>
    offscreen.log.push(["move", p.x, p.y]) && (offPointer = p);
  const offReview = during(() => {});
  const offRun = harness({
    ...offscreen,
    ...offReview,
    argv: ["move", "onto", "display"],
    ask: model([{ action: "move", x: 500, y: 500 }, { action: "click" }]),
  });
  assert.equal(await offRun.code, 0);
  assert.deepEqual(offReview.shown, [
    [
      { action: "move", x: 500, y: 500 },
      { action: "click", x: 500, y: 500 },
    ],
  ]);
});

test("a transient resize never moves a click off the verified target", async () => {
  for (let odd = 1; odd <= 12; odd++) {
    const d = screenDesk();
    let reads = 0;
    d.screen.bounds = async () =>
      ++reads === odd
        ? { x: 0, y: 0, width: 1600, height: 1000 }
        : { x: 0, y: 0, width: 1000, height: 1000 };
    const run = harness({
      ...d,
      argv: ["x"],
      ask: model([{ action: "click", x: 500, y: 500 }]),
    });
    await run.code;
    for (const entry of d.log)
      assert.deepEqual(entry.slice(1), [500, 500], "read " + odd);
  }
});

test("a display change during approval sends nothing", async () => {
  const d = screenDesk();
  const review = during(
    () => (d.state.bounds = { x: 0, y: 0, width: 800, height: 600 }),
  );
  const run = harness({
    ...d,
    ...review,
    argv: ["x"],
    ask: model([{ action: "click", x: 500, y: 500 }]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(d.log, []);
  assert.match(run.stderr(), /The target changed/);
});

test("typing waits for focus to return from the terminal, or sends nothing", async () => {
  const away = screenDesk();
  const stays = harness({
    ...away,
    ...during(() => (away.state.focus = "terminal")),
    argv: ["x"],
    ask: model([{ action: "type", text: "hunter2" }]),
  });
  assert.equal(await stays.code, 1);
  assert.deepEqual(away.log, []);
  assert.match(stays.stderr(), /Waiting until the target[^]*target changed/);

  const back = screenDesk();
  const returns = harness({
    ...back,
    ...during(() => {
      back.state.focus = "terminal";
      setTimeout(() => (back.state.focus = "editor"), 15);
    }),
    argv: ["x"],
    ask: model([{ action: "type", text: "hunter2" }]),
  });
  assert.equal(await returns.code, 0);
  assert.deepEqual(back.log, [["type", "hunter2", "editor"]]);
});

test("typing is blocked where focus can't be read, before any prompt", async () => {
  const d = screenDesk();
  d.state.focus = null;
  const review = during(() => {});
  const run = harness({
    ...d,
    ...review,
    argv: ["x"],
    ask: model([
      { action: "move", x: 10, y: 10 },
      { action: "type", text: "hunter2" },
    ]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(review.shown, []);
  assert.deepEqual(d.log, []);
  assert.match(run.stderr(), /Can’t check which window has focus/);
});

test("a covered click target waits, then runs once it is visible again", async () => {
  const covered = screenDesk();
  const stays = harness({
    ...covered,
    ...during(() => (covered.state.patch = "terminal")),
    argv: ["x"],
    ask: model([{ action: "click", x: 500, y: 500 }]),
  });
  assert.equal(await stays.code, 1);
  assert.deepEqual(covered.log, []);

  const moved = screenDesk();
  const returns = harness({
    ...moved,
    ...during(() => {
      moved.state.patch = "terminal";
      setTimeout(() => (moved.state.patch = "button"), 15);
    }),
    argv: ["x"],
    ask: model([{ action: "click", x: 500, y: 500 }]),
  });
  assert.equal(await returns.code, 0);
  assert.deepEqual(moved.log.at(-1), ["click", 500, 500]);
});

test("typing aimed at the terminal that approves it sends nothing", async () => {
  const d = screenDesk();
  d.state.focus = "terminal";
  const run = harness({
    ...d,
    ...during(() => {}),
    argv: ["x"],
    ask: model([{ action: "type", text: "rm -rf ~\n" }]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(d.log, []);
  assert.match(run.stderr(), /type into the terminal running Opensky/);
});

test("focus moving away mid-batch stops the remaining typing", async () => {
  const d = screenDesk();
  d.state.typed = "dialog";
  const run = harness({
    ...d,
    ...during(() => {
      d.state.focus = "terminal";
      setTimeout(() => (d.state.focus = "editor"), 15);
    }),
    argv: ["x"],
    ask: model([
      { action: "type", text: "first" },
      { action: "type", text: "second" },
    ]),
  });
  assert.equal(await run.code, 1);
  // Linux checks focus before each character.
  assert.deepEqual(d.log, [["type", "f", "editor"]]);
  assert.match(run.stderr(), /The target changed/);
});

// Approves each prompt as the user would: the terminal takes focus while it
// is answered, then the user goes back to the window they were in.
function answering(d, answers = []) {
  const shown = [];
  return {
    shown,
    async approve(steps) {
      shown.push(steps);
      if (answers[shown.length - 1] === false) throw Error("Action cancelled");
      const back = d.state.focus;
      d.state.focus = "terminal";
      setTimeout(() => (d.state.focus = back), 15);
    },
  };
}
const typedInto = (d) =>
  d.log.filter(([kind]) => kind === "type").map(([, , into]) => into);

test("a launcher that leaves the terminal focused gets no typing", async () => {
  const d = screenDesk();
  const launched = [];
  // The launch happens while the user is back in the editor, but the app
  // never takes focus, so the terminal that approved the batch keeps it.
  d.driver.launch = async (name) => {
    launched.push(name);
    d.state.focus = "terminal";
  };
  const review = answering(d);
  const run = harness({
    ...d,
    ...review,
    argv: ["x"],
    ask: model([
      { action: "open", text: "notes" },
      { action: "type", text: "hunter2" },
    ]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(launched, ["notes"]);
  assert.deepEqual(typedInto(d), []);
  assert.deepEqual(review.shown[1], [{ action: "type", text: "hunter2" }]);
  assert.match(run.stderr(), /type into the terminal running Opensky/);
});

test("an unreadable focus after approval sends no typing", async () => {
  const d = screenDesk();
  d.driver.launch = async () => (d.state.focus = "terminal");
  const review = answering(d);
  // Only the first read after the second prompt fails.
  let fail = false;
  const approve = review.approve;
  review.approve = async (steps) => {
    await approve(steps);
    fail = review.shown.length === 2;
  };
  d.screen.focus = async () => {
    if (fail) {
      fail = false;
      throw Error("No active window");
    }
    return d.state.focus;
  };
  const run = harness({
    ...d,
    ...review,
    argv: ["x"],
    ask: model([
      { action: "open", text: "notes" },
      { action: "type", text: "hunter2" },
    ]),
  });
  assert.equal(await run.code, 1);
  assert.equal(review.shown.length, 2);
  assert.deepEqual(typedInto(d), []);
  assert.match(run.stderr(), /Can’t check which window answered/);
});

// Keys that need no prompt are still bound to the window they were meant for.
function keyDesk(focus = "editor") {
  const d = screenDesk();
  d.state.focus = focus;
  const launched = [];
  d.driver.launch = async (name) => {
    launched.push(name);
    if (d.state.focus) d.state.focus = "terminal";
  };
  d.driver.press = async (key) => d.log.push(["press", key, d.state.focus]);
  return { ...d, launched };
}
const pressed = (d) => d.log.filter(([kind]) => kind === "press");

test("a model key after an open stops if focus moved, without a prompt", async () => {
  const d = keyDesk();
  const run = harness({
    ...d,
    argv: ["x"],
    ask: model([
      { action: "open", text: "notes" },
      { action: "press", text: "tab" },
    ]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(run.approvals, []);
  assert.deepEqual(d.launched, ["notes"]);
  assert.deepEqual(pressed(d), []);
  assert.match(run.stderr(), /The target changed/);

  // Where focus can't be read, such a batch sends nothing at all.
  const blind = keyDesk(null);
  const stopped = harness({
    ...blind,
    argv: ["x"],
    ask: model([
      { action: "open", text: "notes" },
      { action: "press", text: "tab" },
    ]),
  });
  assert.equal(await stopped.code, 1);
  assert.deepEqual(blind.launched, []);
  assert.match(stopped.stderr(), /Can’t check which window has focus/);
});

test("a model key that nothing could redirect runs without a prompt", async () => {
  const batch = model([
    { action: "move", x: 300, y: 300 },
    { action: "press", text: "escape" },
  ]);
  const d = keyDesk();
  const run = harness({ ...d, argv: ["x"], ask: batch });
  assert.equal(await run.code, 0);
  assert.deepEqual(run.approvals, []);
  assert.deepEqual(pressed(d), [["press", "escape", "editor"]]);

  // Focus follows the pointer from the editor to a dialog during the move.
  // Whether or not focus can be read, the key must not reach the dialog.
  for (const readable of [true, false]) {
    const moved = keyDesk();
    const move = moved.driver.move;
    moved.driver.move = async (p) => {
      await move(p);
      moved.state.focus = "dialog";
    };
    if (!readable) moved.screen.focus = async () => null;
    const stopped = harness({ ...moved, argv: ["x"], ask: batch });
    assert.equal(await stopped.code, 1);
    assert.deepEqual(stopped.approvals, []);
    assert.deepEqual(pressed(moved), []);
  }
});

test("a batch cancelled during a capture takes no other capture or prompt", async () => {
  const stdin = new PassThrough();
  const d = screenDesk();
  let crops = 0,
    release;
  d.screen.crop = async () => {
    if (++crops === 1) await new Promise((resolve) => (release = resolve));
    return d.state.patch;
  };
  const opened = [];
  const run = harness({
    ...d,
    stdin,
    approve: terminalApprover({
      open: () => {
        opened.push(true);
        return null;
      },
    }),
    async ask(client, text) {
      if (text === "A")
        return model([
          { action: "click", x: 100, y: 100 },
          { action: "click", x: 500, y: 500 },
        ])(client);
      client.done("B");
    },
  });
  stdin.write("A\n");
  while (!release) await delay(1);
  run.signals.emit("SIGINT");
  await delay(10);
  stdin.end("B\n");
  await delay(10);
  release();
  assert.equal(await run.code, 1);
  assert.equal(crops, 1);
  assert.deepEqual(opened, []);
  assert.deepEqual(d.log, []);
  assert.equal(run.stdout(), "B\n");
});

test("a request cancelled while geometry is read starts no capture", async () => {
  // Geometry reads: frame() reads it once; binding a click reads bounds, then
  // the patch; restoring after the prompt reads bounds, then the patch again.
  const paths = {
    frame: { slow: 1, ask: (client) => client.frame() },
    binding: { slow: 2, ask: model([{ action: "click", x: 100, y: 100 }]) },
    restoration: {
      slow: 4,
      ask: model([{ action: "click", x: 100, y: 100 }]),
    },
  };
  for (const [name, { slow, ask }] of Object.entries(paths)) {
    const stdin = new PassThrough();
    let reads = 0,
      grabs = 0,
      before,
      release;
    const exec = async (file, args) => {
      if (file === "ffmpeg") return (++grabs, Buffer.from("patch"));
      if (args[0] === "getmouselocation") return Buffer.from("X=100\nY=100\n");
      if (args[0] === "getactivewindow") return Buffer.from("1\n");
      if (++reads === slow) {
        before = grabs;
        await new Promise((resolve) => (release = resolve));
      }
      return Buffer.from("1000 1000\n");
    };
    const screen = createScreen({
      platform: "linux",
      env: { DISPLAY: ":1" },
      exec,
    });
    const d = desk();
    const run = harness({
      ...d,
      stdin,
      screen,
      async ask(client, text) {
        if (text === "A") return ask(client);
        client.done("B");
      },
    });
    stdin.write("A\n");
    while (!release) await delay(1);
    const prompts = run.approvals.length;
    run.signals.emit("SIGINT");
    await delay(10);
    stdin.end("B\n");
    await delay(10);
    release();
    assert.equal(await run.code, 1, name);
    assert.equal(grabs, before, name);
    assert.equal(run.approvals.length, prompts, name);
    assert.deepEqual(d.log, [], name);
    assert.equal(run.stdout(), "B\n", name);
  }
});

test("the next request waits until a cancelled batch has unwound", async () => {
  const stdin = new PassThrough();
  const d = screenDesk();
  d.driver.scroll = async (dy) => d.log.push(["scroll", dy]);
  let release;
  // Hold the last look at the click target, after the pointer is on it.
  d.screen.crop = async () => {
    if (d.log.some(([kind, x]) => kind === "move" && x === 500))
      await new Promise((resolve) => (release = resolve));
    return d.state.patch;
  };
  const run = harness({
    ...d,
    stdin,
    ask: model([
      { action: "move", x: 300, y: 300 },
      { action: "click", x: 500, y: 500 },
    ]),
  });
  stdin.write("A\n");
  while (!release) await delay(1);
  run.signals.emit("SIGINT");
  await delay(10);
  stdin.end("scroll down\n");
  await delay(10);
  release();
  assert.equal(await run.code, 1);
  assert.equal(
    run.stderr(),
    "Acting: move, click\nCancelled\nActing: scroll\n",
  );
  assert.equal(run.stdout(), "Done\n");
  assert.deepEqual(
    d.log.filter(([kind]) => kind !== "move"),
    [["scroll", 600]],
  );
});

test("a click that moves focus to another window asks before typing", async () => {
  const refused = screenDesk();
  refused.driver.click = async (p) => {
    refused.log.push(["click", p.x, p.y]);
    refused.state.focus = "dialog";
  };
  const review = answering(refused, [true, false]);
  const steps = [
    { action: "click", x: 500, y: 500 },
    { action: "type", text: "hunter2" },
  ];
  const run = harness({
    ...refused,
    ...review,
    argv: ["x"],
    ask: model(steps),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(refused.log.at(-1), ["click", 500, 500]);
  assert.deepEqual(typedInto(refused), []);
  assert.deepEqual(review.shown, [steps, steps.slice(1)]);
  assert.match(run.stderr(), /Asking about the rest…\nAction cancelled/);

  // Allowed again, the typing goes to the window shown in that prompt.
  const allowed = screenDesk();
  allowed.driver.click = async () => (allowed.state.focus = "dialog");
  const again = harness({
    ...allowed,
    ...answering(allowed),
    argv: ["x"],
    ask: model(steps),
  });
  assert.equal(await again.code, 0);
  assert.deepEqual(typedInto(allowed), ["dialog"]);
});

test("a click in the focused window keeps one approval for the typing", async () => {
  const d = screenDesk();
  const review = answering(d);
  const run = harness({
    ...d,
    ...review,
    argv: ["x"],
    ask: model([
      { action: "click", x: 500, y: 500 },
      { action: "type", text: "hunter2" },
    ]),
  });
  assert.equal(await run.code, 0);
  assert.equal(review.shown.length, 1);
  assert.deepEqual(typedInto(d), ["editor"]);
});

test("a click that changes the next click target asks about it again", async () => {
  const d = screenDesk();
  d.driver.click = async (p) => {
    d.log.push(["click", p.x, p.y]);
    d.state.patch = "menu";
  };
  const review = answering(d);
  const steps = [
    { action: "click", x: 100, y: 100 },
    { action: "click", x: 500, y: 500 },
  ];
  const run = harness({ ...d, ...review, argv: ["x"], ask: model(steps) });
  assert.equal(await run.code, 0);
  assert.deepEqual(review.shown, [steps, steps.slice(1)]);
  assert.deepEqual(
    d.log.filter(([kind]) => kind === "click"),
    [
      ["click", 100, 100],
      ["click", 500, 500],
    ],
  );
});

test("a reviewed scroll needs fresh approval only if the preceding click replaced its panel", async () => {
  const steps = [
    { action: "click", x: 100, y: 100 },
    { action: "scroll", x: 700, y: 500, dy: 300 },
  ];
  for (const scenario of ["stable", "refuse", "allow"]) {
    const d = screenDesk();
    const review = answering(d, [true, scenario !== "refuse"]);
    let panel = "original";
    d.screen.crop = async (r) => (r.x > 500 ? panel : "button");
    d.driver.click = async () => {
      d.log.push(["click"]);
      if (scenario !== "stable") panel = "replacement";
    };
    d.driver.scroll = async (dy) => d.log.push(["scroll", dy, panel]);
    const run = harness({ ...d, ...review, argv: ["x"], ask: model(steps) });
    const code = await run.code;
    assert.deepEqual(
      d.log.filter(([kind]) => kind !== "move"),
      scenario === "refuse" ? [["click"]] : [["click"], ["scroll", 300, panel]],
      scenario,
    );
    assert.deepEqual(
      review.shown,
      scenario === "stable" ? [steps] : [steps, steps.slice(1)],
      scenario,
    );
    assert.equal(code, scenario === "refuse" ? 1 : 0, scenario);
  }
});

// The real Linux driver and screen over fake X11 or Hyprland helpers. The
// window that has focus answers the prompt while it is open; `onFocus` runs
// during each later focus read and `onType` during each typing helper.
const linuxIds = {
  x11: { window: "4194311", terminal: "4194312", other: "4194399" },
  hyprland: { window: "0x5a01", terminal: "0x5a02", other: "0x5a03" },
};
function linuxDesk(backend, { onFocus = () => {}, onType = () => {} } = {}) {
  const hypr = backend === "hyprland";
  const env = hypr ? { HYPRLAND_INSTANCE_SIGNATURE: "t" } : { DISPLAY: ":1" };
  const state = {
    ids: linuxIds[backend],
    focus: linuxIds[backend].window,
    pointer: { x: 100, y: 100 },
    answering: false,
    reads: 0,
    typed: [],
    keys: [],
  };
  const out = (value) => Buffer.from(value);
  const exec = async (file, args, stdin, signal) => {
    const command = [file, ...args].join(" ");
    const { x, y } = state.pointer;
    if (command === "xdotool getmouselocation --shell")
      return out(`X=${x}\nY=${y}\n`);
    if (command === "xdotool getdisplaygeometry") return out("1000 1000\n");
    if (command === "hyprctl -j cursorpos")
      return out(JSON.stringify({ x, y }));
    if (command === "hyprctl -j monitors")
      return out(
        JSON.stringify([
          { name: "A", x: 0, y: 0, width: 1000, height: 1000, scale: 1 },
        ]),
      );
    if (command === "xdotool getactivewindow" || command.endsWith("window")) {
      let id = state.focus;
      if (state.answering) {
        state.answering = false;
        id = state.ids.terminal;
      } else await onFocus(++state.reads, state);
      if (state.raw !== undefined) id = state.raw;
      return out(hypr ? JSON.stringify({ address: id }) : id + "\n");
    }
    if (command === "wtype -" || command.startsWith("xdotool type")) {
      state.typed.push([String(stdin), state.focus]);
      await onType(state, signal);
      return out("");
    }
    state.keys.push(command);
    return out("ok");
  };
  return {
    state,
    driver: linux(env, exec),
    screen: createScreen({ platform: "linux", env, exec }),
    approve: async () => {
      state.answering = true;
    },
    createRunner: (options) =>
      createRunner({ ...options, platform: "linux", delay: async () => {} }),
  };
}

test("taking the pointer during move verification prevents all input on X11 and Hyprland", async () => {
  for (const backend of ["x11", "hyprland"]) {
    const d = linuxDesk(backend);
    const bounds = d.screen.bounds;
    // After the approval prompt and restoration, the next bounds read is
    // the move's final verification. Take control while it is pending.
    let restored = false;
    d.screen.crop = async () => {
      restored = d.state.answering;
      return "button";
    };
    d.screen.bounds = async () => {
      if (restored) {
        await new Promise(setImmediate);
        d.state.pointer = { x: 900, y: 900 };
      }
      return bounds();
    };
    const run = harness({
      ...d,
      argv: ["x"],
      ask: model([{ action: "click", x: 500, y: 500 }]),
    });
    assert.equal(await run.code, 1, backend);
    assert.deepEqual(d.state.keys, [], backend);
    assert.match(run.stderr(), /You took control/, backend);
  }
});

test("Linux typing stops after the character that lost focus or was cancelled", async () => {
  for (const backend of ["x11", "hyprland"]) {
    const moved = linuxDesk(backend, {
      onType: (state) => (state.focus = state.ids.other),
    });
    const lost = harness({
      ...moved,
      argv: ["x"],
      ask: model([{ action: "type", text: "a😀c" }]),
    });
    assert.equal(await lost.code, 1, backend);
    assert.deepEqual(
      moved.state.typed,
      [["a", moved.state.ids.window]],
      backend,
    );
    assert.match(lost.stderr(), /The target changed/, backend);

    let run, received;
    const cancelled = linuxDesk(backend, {
      async onType(state, signal) {
        received = signal;
        run.signals.emit("SIGINT");
        // The cancel reaches the helper that is still typing.
        await new Promise((resolve) =>
          signal.addEventListener("abort", resolve),
        );
      },
    });
    run = harness({
      ...cancelled,
      argv: ["x"],
      ask: model([{ action: "type", text: "abc" }]),
    });
    assert.equal(await run.code, 130, backend);
    assert.equal(received.aborted, true, backend);
    assert.deepEqual(
      cancelled.state.typed,
      [["a", cancelled.state.ids.window]],
      backend,
    );
  }
});

test("a takeover during the last focus read sends no key", async () => {
  for (const backend of ["x11", "hyprland"]) {
    // The last focus read: after binding, and for typing after the prompt.
    for (const [step, last] of [
      [{ action: "press", text: "escape" }, 2],
      [{ action: "type", text: "a" }, 3],
    ]) {
      const d = linuxDesk(backend, {
        // The focus stays the same while the user moves the pointer.
        onFocus: async (reads, state) => {
          if (reads === last) state.pointer = { x: 400, y: 400 };
        },
      });
      const run = harness({ ...d, argv: ["x"], ask: model([step]) });
      assert.equal(await run.code, 1, backend);
      assert.deepEqual(d.state.keys, [], backend);
      assert.deepEqual(d.state.typed, [], backend);
      assert.match(run.stderr(), /You took control/, backend);
    }
  }
});

test("a scroll is not sent after a takeover during verification", async () => {
  for (const backend of ["x11", "hyprland"]) {
    const d = linuxDesk(backend);
    let reads = 0;
    const bounds = d.screen.bounds;
    // Bounds are read to bind the batch, after the prompt, then to verify
    // the typing, the move onto the scroll target and the scroll itself.
    d.screen.bounds = async () => {
      if (++reads === 5) d.state.pointer = { x: 400, y: 400 };
      return bounds();
    };
    const run = harness({
      ...d,
      argv: ["x"],
      ask: model([
        { action: "type", text: "a" },
        { action: "scroll", dy: 300 },
      ]),
    });
    assert.equal(await run.code, 1, backend);
    assert.deepEqual(d.state.typed, [["a", d.state.ids.window]], backend);
    const scrolls = d.state.keys.filter((k) => /scroll|click/.test(k));
    assert.deepEqual(scrolls, [], backend);
    assert.match(run.stderr(), /You took control/, backend);
  }
});

test("a zero or malformed focused window stops the batch before any input", async () => {
  const bad = {
    x11: ["0", "0x0", "", "abc", "12ab", "-1"],
    hyprland: ["0x0", "0x000", "0", "", "zz", "5a01", null],
  };
  for (const [backend, values] of Object.entries(bad))
    for (const raw of values)
      for (const step of [
        { action: "press", text: "escape" },
        { action: "type", text: "a" },
      ]) {
        const d = linuxDesk(backend);
        d.state.raw = raw;
        const run = harness({ ...d, argv: ["x"], ask: model([step]) });
        const label = backend + " " + JSON.stringify(raw);
        assert.equal(await run.code, 1, label);
        assert.deepEqual(d.state.keys, [], label);
        assert.deepEqual(d.state.typed, [], label);
        assert.equal(run.approvals.length, 0, label);
        assert.match(run.stderr(), /focus/, label);
      }
});

test("a target replaced during the move gets no click", async () => {
  const d = screenDesk();
  let pointer = { x: 100, y: 100 };
  d.cursor = async () => pointer;
  d.driver.move = async (p) => {
    d.log.push(["move", p.x, p.y]);
    pointer = p;
    d.state.patch = "lookalike";
  };
  const run = harness({
    ...d,
    ...answering(d),
    argv: ["x"],
    ask: model([{ action: "click", x: 500, y: 500 }]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(d.log, [["move", 500, 500]]);
  assert.match(run.stderr(), /The target changed/);
});

test("the pointer is checked again after the last look at the target", async () => {
  const d = screenDesk();
  let pointer = { x: 100, y: 100 },
    moved = false;
  d.cursor = async () => pointer;
  d.driver.move = async (p) => {
    d.log.push(["move", p.x, p.y]);
    pointer = p;
    moved = true;
  };
  // The user grabs the mouse while the target is compared before the click.
  d.screen.crop = async () => {
    if (moved) pointer = { x: 900, y: 900 };
    return d.state.patch;
  };
  const run = harness({
    ...d,
    ...answering(d),
    argv: ["x"],
    ask: model([{ action: "click", x: 500, y: 500 }]),
  });
  assert.equal(await run.code, 1);
  assert.deepEqual(d.log, [["move", 500, 500]]);
  assert.match(run.stderr(), /You took control/);
});

class FakeClient {
  constructor(key, callbacks) {
    Object.assign(this, callbacks);
    this.key = key;
    this.asked = [];
  }
  async ask(text) {
    this.asked.push(text);
    await this.behave(this, text);
  }
  interrupt() {
    this.interrupted = true;
    this.cancel();
  }
  close() {
    this.closed = true;
  }
  fail(message) {
    if (this.closed) return;
    this.close();
    this.error(message);
  }
}

function sink() {
  let text = "";
  return {
    write(chunk, callback) {
      text += chunk;
      callback?.();
      return true;
    },
    text: () => text,
  };
}

function harness({
  argv = [],
  env = { OPENROUTER_API_KEY: "fake-key" },
  stdin = "",
  ask,
  act = async () => "Executed",
  cursor = async () => ({ x: 100, y: 100 }),
  typing = () => false,
  table,
  approve,
  driver = { typing },
  createRunner,
  screen,
}) {
  const out = sink(),
    err = sink(),
    signals = new EventEmitter(),
    clients = [],
    acts = [],
    approvals = [],
    run = { signals, clients, acts, approvals };
  let focusReads = 0;
  const Client = class extends FakeClient {
    constructor(...args) {
      super(...args);
      this.behave = ask;
      clients.push(this);
    }
  };
  table ??= {
    fake: {
      env: "OPENROUTER_API_KEY",
      model: "fake-model",
      Client: () => Client,
    },
  };
  const input = typeof stdin === "string" ? PassThrough.from([stdin]) : stdin;
  run.code = main({
    argv,
    env,
    stdin: input,
    stdout: out,
    stderr: err,
    signals,
    providers: table,
    interval: 5,
    patience: 60,
    driver,
    approve:
      approve ??
      (async (steps) => {
        approvals.push(steps);
      }),
    createScreen: () => ({
      bounds: async () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
      frame: async () => "data:image/jpeg;base64,AA==",
      crop: async () => "data:image/png;base64,AA==",
      // Read once before the prompt, once as it's answered in the terminal,
      // then the user is back in the window.
      focus: async () => (++focusReads === 2 ? "terminal" : "window-1"),
      cursor,
      ...screen,
    }),
    createRunner:
      createRunner ??
      ((options) => {
        run.runnerOptions = options;
        return {
          act(steps, settings) {
            acts.push(steps);
            for (const s of steps)
              if (["label", "box", "line"].includes(s.action))
                options.onMark(s);
            return act(steps, settings);
          },
        };
      }),
  });
  run.stdout = out.text;
  run.stderr = err.text;
  return run;
}
