const test = require("node:test");
const assert = require("node:assert/strict");
const { OpenAI, Google } = require("../app/openai");
const { endpoint } = require("../app/local-services");
const { defaults } = require("../app/providers");

const stream = (...events) =>
  new Response(
    events
      .map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
      .join(""),
    { headers: { "Content-Type": "text/event-stream" } },
  );
const completed = (...output) => ({
  type: "response.completed",
  response: { status: "completed", output },
});
const message = (text) => ({
  type: "message",
  role: "assistant",
  content: [{ type: "output_text", text }],
});
const call = (steps, id = "call-1") => ({
  type: "function_call",
  status: "completed",
  call_id: id,
  name: "desktop",
  arguments: JSON.stringify({ steps }),
});
const reasoning = { type: "reasoning", id: "rs_1", encrypted_content: "xx" };
function client(request, overrides = {}) {
  const log = { done: [], errors: [], statuses: [], acts: [] };
  let frames = 0;
  const bot = new OpenAI(
    "synthetic",
    {
      model: defaults.openai,
      preferences: "Be brief.",
      arm() {},
      cancel() {},
      status: (text) => log.statuses.push(text),
      frame: async () => "data:image/jpeg;base64,frame" + ++frames,
      act: async (steps) => void log.acts.push(steps),
      error: (text) => log.errors.push(text),
      done: (text) => log.done.push(text),
      ...overrides,
    },
    request,
  );
  return { bot, log };
}

test("OpenAI gets the Responses format, with storage off and reasoning replayed", async () => {
  const bodies = [];
  const { bot, log } = client(async (url, init) => {
    assert.equal(url, "https://api.openai.com/v1/responses");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer synthetic");
    const body = JSON.parse(init.body);
    bodies.push(body);
    return bodies.length === 1
      ? stream(completed(reasoning, call([{ action: "scroll", dy: 600 }])))
      : stream(
          { type: "response.output_text.delta", delta: "Fin" },
          { type: "response.output_text.delta", delta: "ished" },
          completed(message("Finished")),
        );
  });
  await bot.ask("Go down twice");
  assert.deepEqual(log.errors, []);
  assert.deepEqual(log.acts, [[{ action: "scroll", dy: 600 }]]);
  assert.deepEqual(log.done, ["Finished"]);
  assert(log.statuses.includes("Fin"));
  const [first, second] = bodies;
  assert.equal(first.store, false);
  assert.equal(first.parallel_tool_calls, false);
  assert.match(first.instructions, /Be brief\./);
  assert.equal(first.tools[0].name, "desktop");
  assert.deepEqual(first.input[0].content, [
    { type: "input_text", text: "Go down twice" },
    { type: "input_image", image_url: "data:image/jpeg;base64,frame1" },
  ]);
  assert.deepEqual(second.input.slice(1, 4), [
    reasoning,
    call([{ action: "scroll", dy: 600 }]),
    { type: "function_call_output", call_id: "call-1", output: "Executed" },
  ]);
  // Only the newest screen is sent again.
  assert(!JSON.stringify(second.input).includes("frame1"));
  assert(JSON.stringify(second.input).includes("frame2"));
});

test("OpenAI replies that stop early, fail or ask for two actions never act", async () => {
  const act = call([{ action: "scroll", dy: 600 }]);
  for (const events of [
    [{ type: "response.output_item.done", item: act }],
    [{ type: "response.failed", response: { error: { message: "secret" } } }],
    [{ type: "response.incomplete" }],
    [{ type: "error", message: "secret" }],
    [completed({ ...act, status: "incomplete" })],
    [completed(act, call([{ action: "scroll", dy: 1 }], "call-2"))],
    [completed({ ...act, name: "shell" })],
    [completed({ ...act, arguments: '{"steps":[{"action":"nope"}]}' })],
    [completed()],
  ]) {
    const { bot, log } = client(async () => stream(...events), {
      act: assert.fail,
    });
    await bot.ask("Do it");
    assert.equal(log.errors.length, 1);
    assert(!log.errors[0].includes("secret"));
    assert.deepEqual(log.done, []);
  }
});

test("Stop during an OpenAI reply drops the action", async () => {
  let release;
  const { bot, log } = client(
    async () => {
      await new Promise((resolve) => (release = resolve));
      return stream(completed(call([{ action: "scroll", dy: 600 }])));
    },
    { act: assert.fail },
  );
  const asked = bot.ask("Do it");
  while (!release) await new Promise((resolve) => setImmediate(resolve));
  bot.interrupt();
  release();
  await asked;
  assert.deepEqual([log.done, log.errors], [[], []]);
});

test("OpenAI and Google only get the words, never the recording", async () => {
  for (const Client of [OpenAI, Google]) {
    const sent = [];
    const bot = new Client(
      "synthetic",
      {
        model: "mock",
        preferences: "",
        arm() {},
        cancel() {},
        status() {},
        frame: async () => "data:image/jpeg;base64,AA==",
        act: assert.fail,
        error: assert.fail,
        done() {},
      },
      async (url, init) => {
        if (url === endpoint("whisper") + "/inference")
          return Response.json({ text: "What is this page about?" });
        assert.equal(url, Client.endpoint);
        sent.push(init.body);
        return Client === OpenAI
          ? stream(completed(message("A budget")))
          : new Response(
              'data: {"choices":[{"index":0,"delta":{"role":"assistant","content":"A budget"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
              { headers: { "Content-Type": "text/event-stream" } },
            );
      },
    );
    await bot.ask(null, "data:audio/wav;base64,YXVkaW8=");
    assert.equal(sent.length, 1);
    assert.match(sent[0], /What is this page about/);
    assert(!sent[0].includes("YXVkaW8="));
  }
});
