const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: tick } = require("node:timers/promises");
const MiniCPM = require("../app/minicpm");

const ok = (data) => ({ ok: true, json: async () => data });
const liveHealth = () =>
  ok({ status: "ok", engine: "comni", opensky_local: true });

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

async function connected() {
  const done = [];
  const errors = [];
  const client = new MiniCPM(
    null,
    {
      cancel() {},
      frame: async () => "data:image/jpeg;base64,YWJj",
      done: (text) => done.push(text),
      error: (text) => errors.push(text),
    },
    Socket,
    async () => liveHealth(),
  );
  const ready = client.voiceReady();
  await tick();
  const ws = client.ws;
  ws.emit("open");
  ws.receive({ type: "session.created", mode: "full_duplex" });
  await ready;
  return { client, ws, done, errors };
}

test("MiniCPM handles non-object JSON frames cleanly instead of throwing uncaught TypeError", async () => {
  for (const payload of ["null", "42"]) {
    const { client, ws, errors } = await connected();
    assert.doesNotThrow(() => ws.emit("message", Buffer.from(payload)));
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Unexpected MiniCPM reply/);
    assert.equal(ws.closed, true);
    client.close();
  }
});

test("MiniCPM delivers consecutive response.done turns without response_id and resets state on listen", async () => {
  const { client, ws, done } = await connected();
  try {
    ws.receive({ type: "response.done", text: "First answer." });
    ws.receive({ type: "response.done", kind: "listen" });
    ws.receive({ type: "response.done", text: "Second answer." });
    ws.receive({ type: "response.done", text: " Third." });

    ws.receive({ type: "response.done", kind: "listen" });
    ws.receive({
      type: "response.output.delta",
      response_id: "r1",
      text: "Chunked",
    });
    ws.receive({ type: "response.done", response_id: "r1", text: "Chunked" });
    ws.receive({ type: "response.done", kind: "listen" });
    ws.receive({ type: "response.done", response_id: "r1", text: "Next turn" });

    assert.deepEqual(done, [
      "First answer.",
      "Second answer.",
      "Second answer. Third.",
      "Chunked",
      "Next turn",
    ]);
  } finally {
    client.close();
  }
});

test("MiniCPM preserves whitespace between caption deltas without repeating a partial caption", async (t) => {
  const { client, ws, done } = await connected();
  t.after(() => client.close());
  for (const text of ["Hello", " ", "world", "\n", "Next line"])
    ws.receive({ type: "response.output.delta", response_id: "r1", text });
  ws.receive({
    type: "response.done",
    response_id: "r1",
    text: "Hello world\nNext line",
  });

  assert.deepEqual(done, ["Hello", "Hello world", "Hello world\nNext line"]);
});
