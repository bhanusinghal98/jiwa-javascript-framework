const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
const {
  discover,
  localSetup,
  endpoint,
  ready,
  WhisperUnavailable,
  studioModel,
  verifyOllama,
} = require("../app/local-services");
const LocalVision = require("../app/local-vision");
const MiniCPM = require("../app/minicpm");

const ok = (data) => ({ ok: true, json: async () => data });
const studio = (vision = true) =>
  ok({
    data: [
      {
        id: "Qwen 4+test",
        owned_by: "monstarx-studio",
        capabilities: { vision },
      },
    ],
  });
const liveHealth = () =>
  ok({ status: "ok", engine: "comni", opensky_local: true });
const frame = "data:image/jpeg;base64,YWJj";

test("Whisper health checks distinguish connection, timeout and readiness failures", async () => {
  for (const [reply, reason] of [
    [new TypeError("private"), /Cannot reach/],
    [new DOMException("private", "TimeoutError"), /timed out/],
    [new Response("private", { status: 503 }), /did not report ready/],
    [new Response("private"), /did not report ready/],
    [ok({ status: "loading" }), /did not report ready/],
  ]) {
    await assert.rejects(
      ready("whisper", async (url, options) => {
        assert.equal(url, endpoint("whisper") + "/health");
        assert.equal(options.redirect, "error");
        assert.equal(options.body, undefined);
        if (reply instanceof Error) throw reply;
        return reply;
      }),
      (error) => {
        assert(error instanceof WhisperUnavailable);
        assert.match(error.message, reason);
        assert(error.message.includes(endpoint("whisper")));
        assert.doesNotMatch(error.message, /private/);
        return true;
      },
    );
  }
});

test("setup verifies local vision metadata and prefers the tested small model", async () => {
  const checked = [];
  const result = await localSetup(async (url, options) => {
    assert.equal(new URL(url).hostname, "127.0.0.1");
    assert.equal(options.redirect, "error");
    if (url.endsWith("/health")) return ok({ status: "ok" });
    if (url.endsWith("/v1/models")) return studio();
    if (url.endsWith("/api/tags"))
      return ok({
        models: [
          { name: "text" },
          { name: "vision:cloud" },
          { name: "qwen3-vl:4b-instruct" },
          { name: "qwen3-vl:2b-instruct" },
        ],
      });
    assert(url.endsWith("/api/show"));
    const { model } = JSON.parse(options.body);
    checked.push(model);
    return ok({ capabilities: model === "text" ? [] : ["vision"] });
  });
  assert.equal(checked.length, 3);
  assert(!checked.includes("vision:cloud"));
  assert.deepEqual(result, {
    speech: true,
    ollama: "qwen3-vl:2b-instruct",
    studio: "Qwen 4+test",
  });
});

test("setup finds the fifth Ollama model and stops after its batch", async () => {
  const models = Array.from({ length: 100 }, (_, i) => ({
    name: "model-" + i,
  }));
  let active = 0,
    peak = 0;
  const checked = [];
  const result = await localSetup(async (url, options) => {
    if (url.endsWith("/api/tags")) return ok({ models });
    if (!url.endsWith("/api/show")) throw Error("offline");
    const { model } = JSON.parse(options.body);
    checked.push(model);
    peak = Math.max(peak, ++active);
    await tick();
    active--;
    if (model === "model-0") throw Error("unavailable");
    if (model === "model-1")
      return ok({ capabilities: ["vision"], remote_model: "remote" });
    return ok({
      capabilities: model === "model-4" ? ["vision"] : ["completion"],
    });
  });
  assert.equal(result.ollama, "model-4");
  assert(peak <= 4);
  assert.deepEqual(
    checked,
    models.slice(0, 8).map((m) => m.name),
  );
});

test("setup stops checking Ollama models when the metadata deadline expires", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", () => deadline.signal);
  let checked = 0;
  const result = await localSetup(async (url) => {
    if (url.endsWith("/api/tags"))
      return ok({ models: Array.from("abcdefgh", (name) => ({ name })) });
    if (!url.endsWith("/api/show")) throw Error("offline");
    checked++;
    await tick();
    deadline.abort();
    throw Error("timeout");
  });
  assert.equal(result.ollama, "");
  assert.equal(checked, 4);
});

test("setup never suggests remote Ollama tags or a text-only model", async () => {
  const result = await localSetup(async (url, options) => {
    if (url.endsWith("/v1/models")) return studio(false);
    if (url.endsWith("/api/tags"))
      return ok({ models: [{ name: "proxy" }, { name: "plain" }] });
    if (url.endsWith("/api/show"))
      return ok(
        JSON.parse(options.body).model === "proxy"
          ? { capabilities: ["vision"], remote_host: "https://example.org" }
          : { capabilities: ["completion"] },
      );
    throw Error("offline");
  });
  assert.deepEqual(result, { speech: false, ollama: "", studio: "" });
});

function callbacks(events) {
  return {
    provider: "studio",
    model: "Qwen 4+test",
    preferences: "",
    arm() {},
    cancel() {},
    status() {},
    frame: async () => frame,
    act: async (steps) => {
      events.push(steps);
    },
    done: (text) => events.push(text),
    error: (text) => events.push(text),
  };
}
test("local endpoints are restricted to IPv4 loopback and valid ports", () => {
  assert.equal(
    endpoint("studio", { OPENSKY_STUDIO_PORT: "8181" }),
    "http://127.0.0.1:8181",
  );
  for (const port of ["0", "65536", "080", "8080@host", "8443/path"]) {
    assert.throws(
      () => endpoint("studio", { OPENSKY_STUDIO_PORT: port }),
      /Invalid local port/,
    );
  }
  assert.throws(() => endpoint("__proto__"), /Unknown local service/);
});
test("identify the running local service before sending input", async () => {
  await assert.rejects(
    studioModel(async () => ok({ data: [{ id: "other" }] })),
    /MonstarX/,
  );
  await assert.rejects(
    studioModel(async () => studio(false)),
    /10 GB/,
  );
  await assert.rejects(
    verifyOllama("vision:cloud", async () => assert.fail()),
    /installed/,
  );
  await assert.rejects(
    verifyOllama("alias", async () =>
      ok({ remote_model: "hosted", capabilities: ["vision"] }),
    ),
    /cloud/,
  );
  await assert.rejects(
    verifyOllama("text", async () => ok({ capabilities: ["tools"] })),
    /vision/,
  );
  await assert.rejects(
    ready("minicpm", async () => ok({ status: "ok", engine: "comni" })),
    /loopback/,
  );
  const requests = [];
  const result = await discover("minicpm", async (url, req) => {
    requests.push(url);
    assert.equal(req.redirect, "error");
    return liveHealth();
  });
  assert.deepEqual(requests, ["http://127.0.0.1:9060/health"]);
  assert.equal(result.speech, true);
});
test("Studio sends the current image and can only label a point request", async () => {
  for (const content of [
    "[50,600]",
    "[(50, 600)]",
    "[1001,0]",
    "[2,3] click",
    '{"answer":"","steps":[{"action":"click"}]}',
  ]) {
    const events = [];
    const client = new LocalVision(
      null,
      callbacks(events),
      async (url, options) => {
        assert.equal(options.redirect, "error");
        if (url.endsWith("/v1/models")) return studio();
        assert.equal(url, "http://127.0.0.1:8080/v1/chat/completions");
        assert.equal(options.headers.Authorization, undefined);
        const body = JSON.parse(options.body);
        assert.equal(body.model, "Qwen 4+test");
        assert.equal(body.messages[0].content[0].image_url.url, frame);
        assert.equal(body.chat_template_kwargs.enable_thinking, false);
        return ok({ choices: [{ message: { content } }] });
      },
    );
    await client.ask("Highlight the Export button");
    if (content.includes("600"))
      assert.deepEqual(events[0], [
        { action: "label", x: 50, y: 600, text: "Export button" },
      ]);
    else assert.match(events[0], /position|locate/);
    client.close();
  }
});
test("a model change or Stop during discovery prevents screen capture", async () => {
  for (const stop of [true, false]) {
    const events = [];
    let frames = 0;
    const client = new LocalVision(
      null,
      {
        ...callbacks(events),
        model: "old",
        frame() {
          frames++;
        },
      },
      async () => studio(),
    );
    const turn = client.ask("describe");
    if (stop) client.close();
    await turn;
    assert.equal(frames, 0);
    if (stop) assert.deepEqual(events, []);
    else assert.match(events[0], /changed/);
  }
});
test("local speech dispatches an exact built-in after 260 ms without capturing the screen", async () => {
  const events = [],
    requests = [];
  const client = new LocalVision(
    null,
    { ...callbacks(events), frame: () => assert.fail("unexpected frame") },
    async (url, req) => {
      requests.push(url);
      assert.equal(req.redirect, "error");
      const bytes = Buffer.from(await req.body.get("file").arrayBuffer());
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
      assert.equal(bytes.readUInt32LE(24), 16000);
      assert.equal(bytes.readUInt32LE(40), 10 * 640);
      return ok({ text: " Scroll down. " });
    },
  );
  for (let i = 0; i < 4; i++) client.audio(Buffer.alloc(640, 10));
  for (let i = 0; i < 12; i++) client.audio(Buffer.alloc(640));
  await tick();
  assert.deepEqual(requests, ["http://127.0.0.1:8178/inference"]);
  assert.deepEqual(events, []);
  client.audio(Buffer.alloc(640));
  await tick();
  assert.deepEqual(requests, ["http://127.0.0.1:8178/inference"]);
  assert.deepEqual(events[0], [{ action: "scroll", dy: 600 }]);
  client.close();
});
class Socket extends EventEmitter {
  sent = [];
  bufferedAmount = 0;
  send(raw) {
    this.sent.push(JSON.parse(raw));
  }
  close() {
    this.closed = true;
    this.emit("close");
  }
  receive(value) {
    this.emit("message", JSON.stringify(value));
  }
}
async function connected(getFrame) {
  const events = [];
  const client = new MiniCPM(
    null,
    { ...callbacks(events), frame: getFrame },
    Socket,
    async () => liveHealth(),
  );
  const ready = client.voiceReady();
  await tick();
  const ws = client.ws;
  ws.emit("open");
  assert.equal(ws.sent[0].payload.mode, "full_duplex");
  ws.receive({ type: "session.created", mode: "full_duplex" });
  await ready;
  return { events, client, ws };
}
test("MiniCPM streams one second per frame, including silence, and never executes captions", async () => {
  const { events, client, ws } = await connected(async (background) => {
    assert.equal(background, true);
    return frame;
  });
  try {
    for (let i = 0; i < 49; i++) client.audio(Buffer.alloc(640));
    assert.equal(ws.sent.length, 1);
    client.audio(Buffer.alloc(640));
    await tick();
    assert.deepEqual(ws.sent[1].input.video_frames, ["YWJj"]);
    assert.deepEqual(
      Buffer.from(ws.sent[1].input.audio, "base64"),
      Buffer.alloc(16000 * 4),
    );
    const reply = { response_id: "a", text: '{"action":"click"}' };
    ws.receive({ ...reply, type: "response.output.delta" });
    ws.receive({ ...reply, type: "response.done" });
    assert.deepEqual(events, [reply.text]);
  } finally {
    client.close();
  }
  assert.equal(ws.closed, true);
});
test("Stop during a MiniCPM capture discards the pending input and all late replies", async () => {
  const paused = Promise.withResolvers();
  const { events, client, ws } = await connected(() => paused.promise);
  for (let i = 0; i < 50; i++) client.audio(Buffer.alloc(640));
  client.close();
  paused.resolve(frame);
  ws.receive({ type: "response.done", text: "late" });
  await tick();
  assert.equal(ws.sent.length, 1);
  assert.deepEqual(events, []);
});
