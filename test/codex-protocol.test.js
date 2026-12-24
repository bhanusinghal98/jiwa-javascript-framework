const test = require("node:test");
const assert = require("node:assert/strict");
const childProcess = require("node:child_process");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { setImmediate: tick } = require("node:timers/promises");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function withFakeCodex(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-codex-proto-"));
  const cli = path.join(
    dir,
    process.platform === "win32" ? "codex.exe" : "codex",
  );
  fs.writeFileSync(cli, "");
  const savedPath = process.env.PATH;
  process.env.PATH = dir + path.delimiter + (savedPath || "");
  let child;
  const origSpawn = childProcess.spawn;
  childProcess.spawn = () => {
    child = new EventEmitter();
    child.stdin = new PassThrough();
    child.stdout = new PassThrough();
    child.kill = () => {};
    return child;
  };
  const modPath = require.resolve("../app/codex");
  delete require.cache[modPath];
  t.after(() => {
    childProcess.spawn = origSpawn;
    process.env.PATH = savedPath;
    delete require.cache[modPath];
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const { Server } = require("../app/codex");
  const server = new Server();
  return { server, child };
}

test("Codex Server ignores non-object JSON lines and handles missing error messages or null account results", async (t) => {
  const { server, child } = withFakeCodex(t);
  try {
    const req = server.request("demo/call");
    assert.doesNotThrow(() => {
      child.stdout.write("null\n");
      child.stdout.write("123\n");
      child.stdout.write('{"id":1,"error":{"code":-32000}}\n');
    });
    await assert.rejects(req, /Codex request failed/);

    const accountCheck = server.account();
    await tick();
    child.stdout.write('{"id":2,"result":{}}\n');
    await tick();
    child.stdout.write('{"id":3,"result":null}\n');
    assert.equal(await accountCheck, false);
  } finally {
    server.close();
  }
});

test("Subscription guards malformed delta, completed item, and missing turn payload", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  const done = [];
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => "data:image/jpeg;base64,AA==",
      act: async () => {},
      done: (s) => done.push(s),
      error() {},
    },
    Mock,
  );
  await bot.ask("hello");
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/agentMessage/delta",
    params: { threadId: "t1", turnId: "turn1", delta: "Ready." },
  });
  await bot.receive({
    method: "item/completed",
    params: { threadId: "t1", turnId: "turn1" },
  });
  await bot.receive({
    method: "item/completed",
    params: {
      threadId: "t1",
      turnId: "turn1",
      item: { type: "agentMessage" },
    },
  });
  await bot.receive({
    method: "turn/completed",
    params: {
      threadId: "t1",
      turn: { id: "turn1", status: "completed" },
    },
  });
  assert.deepEqual(done, ["Ready."]);
  assert.ok(!statuses.some((s) => String(s).includes("undefined")));

  await bot.ask("second");
  await assert.rejects(
    bot.receive({
      method: "turn/completed",
      params: { threadId: "t1", turnId: "turn1" },
    }),
    /ChatGPT request interrupted/,
  );
  bot.close();
});

test("closed Subscription ignores late ask and audio calls", async () => {
  const { Subscription } = require("../app/codex");
  const statuses = [];
  let frames = 0;
  class Mock {
    account() {
      return true;
    }
    async request(method) {
      if (method === "model/list")
        return {
          data: [{ model: "mock", inputModalities: ["audio", "image"] }],
        };
      if (method === "thread/start") return { thread: { id: "t1" } };
      if (method === "turn/start") return { turn: { id: "turn1" } };
    }
    send() {}
    close() {}
  }
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status: (s) => statuses.push(s),
      preferences: "",
      frame: async () => {
        frames++;
        return "data:image/jpeg;base64,AA==";
      },
      act: async () => {},
      done() {},
      error() {},
    },
    Mock,
  );
  await bot.ready;
  bot.close();
  statuses.length = 0;
  await bot.ask("after close");
  for (let i = 0; i < 10; i++) bot.audio(Buffer.alloc(960, 20));
  assert.equal(frames, 0);
  assert.deepEqual(statuses, []);
});

test("ChatGPT uses audio capability for voice only and respects the saved text model", async () => {
  const { Subscription } = require("../app/codex");
  const models = [
    { model: "text", inputModalities: ["image", "text"] },
    { model: "hidden", hidden: true, inputModalities: ["image", "audio"] },
    { model: "voice", inputModalities: ["image", "audio"] },
    { model: "second", inputModalities: ["image", "audio"] },
  ];
  const started = [];
  class Mock {
    async account() {
      return true;
    }
    async request(method, args) {
      if (method === "model/list") return { data: models };
      assert.equal(method, "thread/start");
      started.push(args.model);
      return { thread: { id: "mock" } };
    }
    close() {}
  }
  for (const [model, voiceSession] of [
    ["text", false],
    ["text", true],
    ["second", true],
  ]) {
    const sub = new Subscription(
      null,
      { model, voiceSession, error: assert.fail },
      Mock,
    );
    await sub.ready;
    if (voiceSession) await sub.voiceReady();
    sub.close();
  }
  models.splice(2);
  const none = new Subscription(
    null,
    { model: "text", voiceSession: true, error: () => {} },
    Mock,
  );
  await assert.rejects(none.voiceReady(), /microphone audio/);
  assert.deepEqual(started, ["text", "voice", "second"]);
});
