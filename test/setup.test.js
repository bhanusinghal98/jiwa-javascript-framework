// Setup, the shortcut, downloads and the private model, without a desktop.
const test = require("node:test");
const assert = require("node:assert/strict");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { gzipSync } = require("node:zlib");
const { Hotkey, parse, labels, conflict } = require("../app/hotkey");
const { download } = require("../app/download");
const { extract, extractAll } = require("../app/connector");
const { OnDevice, ModelServer, model, total } = require("../app/on-device");
const { trouble, unanswered } = require("../app/trouble");
const { setOption } = require("../app/options");

const folder = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-setup-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const tr = (text, values = {}) =>
  text.replace(/\{(\w+)\}/g, (_, name) => values[name]);

function keyboard(taken = []) {
  const held = new Map();
  return {
    held,
    register: (key, fn) =>
      !taken.includes(key) && !held.has(key) && !!held.set(key, fn),
    unregister: (key) => held.delete(key),
    isRegistered: (key) => held.has(key),
  };
}
const apple = (hotkeys) => async () => ({
  stdout: JSON.stringify({ AppleSymbolicHotKeys: hotkeys }),
});

test("a shortcut needs a key that ordinary typing doesn't use", () => {
  for (const value of ["Control+Space", "Alt+F5", "Shift+F5", "Alt+Shift+K"])
    assert.ok(parse(value, "darwin"), value);
  for (const value of [
    "Space",
    "Shift+A",
    "Control",
    "Control+Control+A",
    "Control+Escape",
    "Super+A",
    "rm -rf",
    null,
  ])
    assert.equal(parse(value, "darwin"), null, String(value));
  assert.equal(parse("Super+A", "win32"), null);
  assert.deepEqual(labels("Control+Alt+Space", "darwin"), ["⌃", "⌥", "Space"]);
  assert.deepEqual(labels("Control+Space", "win32"), ["Ctrl", "Space"]);
});

test("keys that macOS keeps for itself are never offered", async () => {
  const used = (id, mask) => ({
    [id]: { enabled: true, value: { parameters: [32, 49, mask] } },
  });
  const control = 1 << 18;
  assert.equal(
    await conflict("Control+Space", "darwin", apple(used(60, control))),
    "input",
  );
  assert.equal(await conflict("Control+Space", "darwin", apple({})), null);
  assert.equal(
    await conflict("Command+Space", "darwin", apple({})),
    "Spotlight",
  );
  const run = apple(used(60, control));
  const hotkey = new Hotkey(keyboard(), () => {}, { platform: "darwin", run });
  assert.equal(await hotkey.start(), "Alt+Space");
});

test("changing the shortcut keeps the old one until the new one works", async () => {
  const keys = keyboard(["Control+K"]);
  const hotkey = new Hotkey(keys, () => {}, { platform: "win32" });
  assert.equal(await hotkey.start(), "Control+Space");
  hotkey.pause();
  assert.equal(keys.held.size, 0);
  assert.deepEqual(await hotkey.change("Control+K"), {
    error: "taken",
    owner: null,
  });
  assert.ok(keys.held.has("Control+Space"));
  assert.equal((await hotkey.change("Space")).error, "unsuitable");
  assert.deepEqual(await hotkey.change("Alt+J"), { value: "Alt+J" });
  assert.deepEqual([...keys.held.keys()], ["Alt+J"]);
  // A saved shortcut that another app took falls back, and says so.
  const other = new Hotkey(keyboard(["Alt+J"]), () => {}, {
    platform: "win32",
  });
  assert.equal(await other.start("Alt+J"), "Control+Space");
  assert.equal(other.lost, true);
});

const body = Buffer.from("synthetic model ".repeat(64));
const item = {
  url: "https://example.com/model",
  size: body.length,
  digest: createHash("sha256").update(body).digest("hex"),
};
function reply(data, status = 200) {
  const response = new Response(data, { status });
  Object.defineProperty(response, "url", { value: item.url });
  return response;
}

test("a stopped download continues where it was and is checked before use", async (t) => {
  const file = path.join(folder(t), "model");
  await assert.rejects(
    download(item, file, { request: async () => reply(body.subarray(0, 100)) }),
    { kind: "stopped" },
  );
  assert.equal(fs.existsSync(file), false);
  let range;
  await download(item, file, {
    request: async (_, { headers }) => {
      range = headers.Range;
      return reply(body.subarray(100), 206);
    },
  });
  assert.equal(range, "bytes=100-");
  assert.deepEqual(fs.readFileSync(file), body);
});

test("a changed download is thrown away, and cancelling keeps what arrived", async (t) => {
  const file = path.join(folder(t), "model");
  const changed = Buffer.from(body);
  changed[5] ^= 1;
  await assert.rejects(
    download(item, file, { request: async () => reply(changed) }),
    { kind: "changed" },
  );
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  const controller = new AbortController();
  const slow = new ReadableStream({
    pull(stream) {
      stream.enqueue(body.subarray(0, 10));
      controller.abort();
    },
  });
  await assert.rejects(
    download(item, file, {
      signal: controller.signal,
      request: async () => reply(slow),
    }),
    { kind: "cancelled" },
  );
  assert.equal(fs.existsSync(file), false);
});

function tar(entries) {
  const blocks = entries.map(([name, data, type = "0"]) => {
    const header = Buffer.alloc(512);
    header.write(name);
    header.write(data.length.toString(8).padStart(11, "0"), 124);
    header.write(type, 156);
    return Buffer.concat([
      header,
      data,
      Buffer.alloc((512 - (data.length % 512)) % 512),
    ]);
  });
  return gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
}

test("only the expected program leaves the ChatGPT connector's package", async (t) => {
  const dir = folder(t);
  const archive = path.join(dir, "connector.tgz");
  const output = path.join(dir, "codex");
  const wanted = "package/vendor/bin/codex";
  fs.writeFileSync(
    archive,
    tar([
      ["../outside", Buffer.from("no")],
      [wanted, Buffer.from("link"), "2"],
      [wanted, Buffer.from("program")],
    ]),
  );
  await extract(archive, wanted, output);
  assert.equal(fs.readFileSync(output, "utf8"), "program");
  assert.deepEqual(fs.readdirSync(dir).sort(), ["codex", "connector.tgz"]);
  assert.equal(fs.existsSync(path.join(dir, "../outside")), false);
  fs.writeFileSync(archive, tar([["package/other", Buffer.from("x")]]));
  await assert.rejects(extract(archive, wanted, output), { kind: "changed" });
});

test("the private model only starts when all of it is here", async (t) => {
  const dir = folder(t);
  let started = 0;
  const server = {
    available: () => true,
    start: async () => "http://127.0.0.1:" + ++started,
    close() {},
  };
  const device = new OnDevice({ folder: dir, server, memory: 8 * 2 ** 30 });
  assert.equal(device.state().state, "idle");
  assert.equal(device.state().memory, 8);
  await assert.rejects(device.start(), /isn’t here yet/);
  // Sparse files stand in for 1.9 GB of weights.
  for (const { name, size } of model.files) {
    const file = fs.openSync(path.join(dir, name), "w");
    fs.ftruncateSync(file, size);
    fs.closeSync(file);
  }
  assert.equal(device.state().state, "ready");
  assert.equal(device.state().done, total);
  await device.start();
  assert.equal(started, 1);
  device.close();
});

test("a stopped model download says so and keeps its place", async (t) => {
  const states = [];
  const device = new OnDevice({
    folder: folder(t),
    server: { available: () => true, close() {} },
    changed: ({ state, done }) => states.push([state, done]),
    request: async (url) => {
      assert.match(url, /^https:\/\/huggingface\.co\/Qwen\//);
      const response = new Response(Buffer.alloc(50));
      Object.defineProperty(response, "url", { value: url });
      return response;
    },
  });
  await device.download();
  assert.deepEqual(states.at(-1), ["stopped", 50]);
  device.close();
});

test("the model server is private to Opensky and never goes online", () => {
  const args = new ModelServer("programs", "models").args(9, "/secret");
  const after = (name) => args[args.indexOf(name) + 1];
  assert.equal(after("--host"), "127.0.0.1");
  assert.equal(after("--api-prefix"), "/secret");
  assert.ok(args.includes("--offline"));
});

test("every problem names a way forward", () => {
  const ask = (message, connection = "chatgpt") =>
    trouble(message, { connection, platform: "darwin", tr });
  for (const [message, connection, id, act] of [
    ["Check your microphone", "openai", "microphone", "mic"],
    ["Allow Accessibility in Settings", "openai", "access", "setup:access"],
    ["Sign in with ChatGPT", "chatgpt", "signedOut", "setup:chatgpt"],
    ["usage limit reached", "chatgpt", "limit", "setup:ai"],
    ["Check your OpenAI API key.", "openai", "key", "setup:key"],
    ["fetch failed", "openai", "offline", "retry"],
    ["fetch failed", "custom", "server", "retry"],
    ["The local model is still downloading.", "here", "missing", "setup:local"],
    ["Something else", "openai", "other", "retry"],
  ]) {
    const page = ask(message, connection);
    assert.equal(page.id, id, message);
    assert.equal(page.right.act, act, message);
    assert.ok(page.left.label && page.title && page.text);
    assert.doesNotMatch(page.title + page.text, /\{|undefined/);
  }
  // After “no”, trying again asks the question again. It never just acts.
  assert.equal(unanswered("no", "send", tr).title, "Not sent");
  assert.equal(unanswered("timeout", "pay", tr).right.act, "carry");
});

test("a window can only store the settings it is meant to change", () => {
  assert.equal(setOption({}, "reviewMode", "all").reviewMode, "all");
  assert.equal(setOption({ a: 1 }, "show", "dock").a, 1);
  for (const [name, value] of [
    ["reviewMode", "clicks"],
    ["onboarded", true],
    ["secret", "x"],
    ["__proto__", {}],
    ["voice", "yes"],
    ["preferences", "x".repeat(3001)],
    ["setupStep", "../x"],
  ])
    assert.throws(() => setOption({}, name, value), undefined, name);
});

test("the ChatGPT connector arrives with its tool helper or not at all", async (t) => {
  const dir = folder(t);
  const archive = path.join(dir, "connector.tgz");
  const codex = path.join(dir, "codex");
  const host = path.join(dir, "codex-code-mode-host");
  const files = [
    ["package/vendor/bin/codex", codex],
    ["package/vendor/bin/codex-code-mode-host", host],
  ];
  fs.writeFileSync(
    archive,
    tar([
      ["package/vendor/bin/codex", Buffer.from("program")],
      ["package/vendor/bin/codex-code-mode-host", Buffer.from("helper")],
    ]),
  );
  await extractAll(archive, files);
  assert.equal(fs.readFileSync(codex, "utf8"), "program");
  assert.equal(fs.readFileSync(host, "utf8"), "helper");
  // A package without the helper leaves nothing half installed.
  fs.rmSync(codex);
  fs.rmSync(host);
  fs.writeFileSync(
    archive,
    tar([["package/vendor/bin/codex", Buffer.from("program")]]),
  );
  await assert.rejects(extractAll(archive, files), { kind: "changed" });
  assert.deepEqual(fs.readdirSync(dir), ["connector.tgz"]);
});

test("Mac Control+Space toggles the bar alongside a saved custom shortcut", async () => {
  const keys = keyboard();
  let visible = false;
  const hotkey = new Hotkey(keys, () => (visible = !visible), {
    platform: "darwin",
    run: apple({}),
  });
  assert.equal(await hotkey.start("Alt+J"), "Alt+J");
  keys.held.get("Control+Space")();
  assert.ok(visible);
  keys.held.get("Alt+J")();
  assert.ok(!visible);
  hotkey.pause();
  assert.equal(keys.held.size, 0);
  hotkey.resume();
  assert.equal(keys.held.size, 2);
  assert.deepEqual(await hotkey.change("Control+Space"), {
    value: "Control+Space",
  });
  assert.equal(keys.held.size, 1);
  assert.equal(hotkey.extra, null);
});
test("Mac never promises a Control+Space shortcut reserved for input switching", async () => {
  const keys = keyboard();
  const run = apple({
    60: { enabled: true, value: { parameters: [32, 49, 1 << 18] } },
  });
  const hotkey = new Hotkey(keys, () => {}, { platform: "darwin", run });
  assert.equal(await hotkey.start("Control+Space"), "Alt+Space");
  assert.equal(hotkey.lost, true);
  assert.equal(hotkey.extra, null);
  assert.equal(keys.held.has("Control+Space"), false);
});
