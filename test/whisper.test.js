const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { WhisperServer, files } = require("../app/whisper");
const {
  ready,
  transcribe,
  usePackagedWhisper,
  WhisperUnavailable,
} = require("../app/local-services");

const wav = "data:audio/wav;base64,UklGRg==";
const ok = (data) => ({
  ok: true,
  json: async () => data,
  arrayBuffer: async () => new ArrayBuffer(0),
});
const healthy = async (url) =>
  ok(url.endsWith("/health") ? { status: "ok" } : { text: " Scroll down." });

function fixture(options = {}) {
  const launched = [];
  const spawn = (program, args, { cwd, stdio }) => {
    const child = new EventEmitter();
    Object.assign(child, {
      program: path.basename(program),
      args,
      cwd,
      stdio,
      pid: launched.length + 1,
      stdin: Object.assign(new EventEmitter(), { end() {} }),
      kill() {
        child.killed = true;
      },
    });
    launched.push(child);
    options.launched?.(child);
    return child;
  };
  const server = new WhisperServer("/speech", {
    platform: "win32",
    request: healthy,
    ...options,
    spawn,
  });
  return { server, launched };
}

test("the packaged server is private to Opensky and starts once", async () => {
  const { server, launched } = fixture();
  const [a, b] = await Promise.all([server.start(), server.start()]);
  assert.equal(a, b);
  assert.equal(await server.start(), a);
  assert.equal(launched.length, 1);
  assert.match(a, /^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]{32}$/);
  const { args, cwd, stdio } = launched[0];
  assert.equal(args[args.indexOf("--host") + 1], "127.0.0.1");
  assert(a.endsWith(args[args.indexOf("--request-path") + 1]));
  // A user name outside the Windows code page must not reach the server.
  assert.equal(cwd, "/speech");
  assert.equal(path.basename(args.at(-1)), args.at(-1));
  assert.equal(stdio[0], "pipe");
  const other = fixture();
  assert.notEqual(
    new URL(await other.server.start()).pathname,
    new URL(a).pathname,
  );
});

test("a processor without AVX moves to the compatible build and stays there", async () => {
  const { server, launched } = fixture({
    launched: (child) => {
      if (child.program === "whisper-server.exe")
        setImmediate(() => child.emit("exit", 0xc000001d));
    },
    request: async (url, options) => {
      if (launched.at(-1).program === "whisper-server.exe")
        return new Promise((_, reject) =>
          options.signal.addEventListener("abort", () =>
            reject(options.signal.reason),
          ),
        );
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server.exe", "whisper-server-compat.exe"],
  );
  launched.at(-1).emit("exit", 1);
  await server.start();
  assert.equal(launched.at(-1).program, "whisper-server-compat.exe");
});

test("a connection lost just before the crash still picks the compatible build", async () => {
  const { server, launched } = fixture({
    request: async (url) => {
      const child = launched.at(-1);
      if (
        child.program === "whisper-server.exe" &&
        url.endsWith("/inference")
      ) {
        setImmediate(() => child.emit("exit", 0xc000001d));
        throw new TypeError("fetch failed");
      }
      return healthy(url);
    },
  });
  await server.start();
  assert.deepEqual(
    launched.map((c) => c.program),
    ["whisper-server.exe", "whisper-server-compat.exe"],
  );
});

test("a damaged installation says so and asks no other speech server", async () => {
  const { server, launched } = fixture();
  server.incomplete = true;
  usePackagedWhisper(server);
  try {
    await assert.rejects(
      ready("whisper", async () => assert.fail("Contacted another server")),
      /Local Whisper is unavailable in this Jiwa installation/,
    );
    assert.equal(launched.length, 0);
  } finally {
    usePackagedWhisper(null);
  }
});

test("other failures retry the same build, then give up", async () => {
  const { server, launched } = fixture({
    launched: (child) => setImmediate(() => child.emit("exit", 1)),
    request: async () => {
      throw Error("fetch failed");
    },
  });
  await assert.rejects(server.start(), /exited with 1/);
  assert.deepEqual(
    launched.map((c) => c.program),
    Array(3).fill("whisper-server.exe"),
  );
});

test("a stalled server is stopped instead of hanging voice", async () => {
  const { server, launched } = fixture({
    timeout: 30,
    request: async () => ({ ok: false }),
  });
  await assert.rejects(server.start(), { name: "TimeoutError" });
  assert.deepEqual(
    launched.map((c) => c.killed),
    [true],
  );
});

test("closing Opensky stops the server, even while it starts", async () => {
  const running = fixture();
  await running.server.start();
  running.server.close();
  assert(running.launched[0].killed);
  await assert.rejects(running.server.start(), /closing/);

  const { server, launched } = fixture({
    request: async () => ({ ok: false }),
    launched: (child) => {
      child.kill = () => {
        child.killed = true;
        setImmediate(() => child.emit("exit", null));
      };
    },
  });
  const starting = server.start();
  while (!launched.length) await new Promise(setImmediate);
  server.close();
  await assert.rejects(starting);
  assert.equal(launched.length, 1);
});

test("speech uses the packaged server, restarts it and explains a failure", async (t) => {
  t.after(() => usePackagedWhisper(null));
  const { signal } = new AbortController();
  const { server, launched } = fixture();
  usePackagedWhisper(server);
  const urls = [];
  const request = async (url) => {
    urls.push(url);
    return healthy(url);
  };
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  launched[0].emit("exit", 1);
  assert.equal(await transcribe(wav, request, signal, "en"), "Scroll down");
  assert.equal(launched.length, 2);
  assert.notEqual(urls[0], urls[1]);
  assert(urls.every((url) => /\/[a-f0-9]{32}\/inference$/.test(url)));

  usePackagedWhisper({ start: () => Promise.reject(Error("spawn EACCES")) });
  await assert.rejects(ready("whisper"), (error) => {
    assert(error instanceof WhisperUnavailable);
    assert.match(error.message, /Voice couldn’t start.*You can still type/);
    assert.doesNotMatch(error.message, /127\.0\.0\.1|whisper-server|EACCES/);
    return true;
  });
});

test("an incomplete installation falls back to a separate server", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-speech-"));
  try {
    for (const platform of ["darwin", "win32"]) {
      const server = new WhisperServer(dir, { platform });
      const list = files(platform);
      for (const name of list) {
        assert.equal(server.available(), false);
        fs.writeFileSync(path.join(dir, name), "");
      }
      assert.equal(server.available(), true);
      for (const name of list) fs.rmSync(path.join(dir, name));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("voice problems never ask people to start a server", () => {
  const { translate } = require("../app/i18n");
  for (const text of [
    "Voice couldn’t start. Try again, or reopen Opensky. You can still type.",
    "Voice couldn’t start. You can skip this and type, then try again later.",
    "Voice stopped unexpectedly. Try again.",
  ]) {
    assert.doesNotMatch(text, /whisper|server/i);
    for (const locale of ["ko", "zh-Hans", "zh-Hant"])
      assert.notEqual(translate(locale, text), text, locale);
  }
});
