const test = require("node:test");
const assert = require("node:assert/strict");
const { readMessage } = require("../app/chat-stream");
const { OpenRouter } = require("../app/openrouter");
const { Vercel } = require("../app/vercel");

const headers = { "Content-Type": "Text/Event-Stream ; charset=utf-8" };
const response = (data) => new Response(data, { headers });
const event = (data) => "data: " + JSON.stringify(data) + "\n\n";
const delta = (part = {}, finish_reason = null) =>
  event({ choices: [{ index: 0, delta: part, finish_reason }] });
const tool = (args, name = "desktop") => ({
  index: 0,
  id: "call-1",
  type: "function",
  function: { name, arguments: args },
});
const calls = (...parts) => ({ tool_calls: parts });
const finish = delta({}, "tool_calls");
const args = JSON.stringify({ steps: [{ action: "scroll", dy: 200 }] });

function streaming() {
  let source;
  const state = { cancelled: 0 };
  const body = new ReadableStream({
    start(controller) {
      source = controller;
    },
    cancel() {
      state.cancelled++;
    },
  });
  state.send = (text) => source.enqueue(Buffer.from(text));
  state.response = response(body);
  return state;
}

test("non-streaming gateways keep complete JSON and headerless mocks", async () => {
  const message = { role: "assistant", content: "Hello", provider: "custom" };
  const payload = { choices: [{ message }] };
  assert.deepEqual(await readMessage(Response.json(payload)), message);
  assert.equal(await readMessage({ json: async () => payload }), message);
  assert.equal(await readMessage({ json: async () => ({}) }), undefined);
});

test("JSON answers require a successful finish when the gateway reports one", async () => {
  const message = { role: "assistant", content: "A partial answer" };
  const choice = { index: 0, message, finish_reason: "stop" };
  for (const tool_calls of [undefined, null, []]) {
    const payload = {
      choices: [{ ...choice, message: { ...message, tool_calls } }],
    };
    const answer = await readMessage(Response.json(payload));
    assert.equal(answer.content, message.content);
  }
  for (const result of [
    { error: "private", choices: [choice] },
    { choices: [{ ...choice, error: "private" }] },
    { choices: [{ ...choice, message: { ...message, error: "private" } }] },
    { choices: [{ ...choice, message: { ...message, tool_calls: {} } }] },
    ...["length", "content_filter", "tool_calls", "error", null].map(
      (finish_reason) => ({ choices: [{ ...choice, finish_reason }] }),
    ),
  ])
    await assert.rejects(readMessage(Response.json(result)), {
      message: "The model sent an invalid response.",
    });
});

test("JSON tool replies respect the finish reason and preserve gateway metadata", async () => {
  const message = {
    role: "assistant",
    ...calls({ ...tool(args), extra_content: { signature: "opaque" } }),
  };
  const choice = { index: 0, message, finish_reason: "tool_calls" };
  for (const entry of [choice, { message }])
    assert.deepEqual(
      await readMessage(Response.json({ choices: [entry] })),
      message,
    );
  for (const result of [
    { choices: [choice, choice] },
    { choices: [{ ...choice, index: 1 }] },
    { error: { message: "private" }, choices: [choice] },
    { type: "error", choices: [choice] },
    { choices: [{ ...choice, error: "private" }] },
    { choices: [{ ...choice, message: { ...message, error: "private" } }] },
    { choices: [{ ...choice, message: { ...message, function_call: {} } }] },
    { choices: [{ ...choice, message: { ...message, refusal: "private" } }] },
    { choices: [{ ...choice, message: { ...message, role: "user" } }] },
    ...["length", "content_filter", "stop", "error", null].map(
      (finish_reason) => ({ choices: [{ ...choice, finish_reason }] }),
    ),
  ])
    await assert.rejects(readMessage(Response.json(result)), {
      message: "The model sent an invalid response.",
    });
});

test("only the terminal choice releases a tool, without waiting for usage or EOF", async () => {
  const stream = streaming();
  const previews = [];
  const read = readMessage(stream.response, undefined, (text) =>
    previews.push(text),
  );
  const extra = { google: { thought_signature: "signed" } };
  const details = [{ type: "reasoning.encrypted", data: "opaque" }];
  stream.send(
    ": OPENROUTER PROCESSING\n\n" +
      delta({ role: "assistant", reasoning_details: details }),
  );
  stream.send(
    delta(calls({ ...tool(args.slice(0, 8), "desk"), extra_content: extra })),
  );
  stream.send(
    delta(
      calls({ index: 0, function: { name: "top", arguments: args.slice(8) } }),
    ),
  );
  // The arguments are already valid JSON, but the response is still open.
  let ready = false;
  read.then(() => {
    ready = true;
  });
  await new Promise(setImmediate);
  assert.equal(ready, false);
  stream.send(finish);
  const result = await read;
  assert.deepEqual(result, {
    role: "assistant",
    content: null,
    reasoning_details: details,
    tool_calls: [
      {
        id: "call-1",
        type: "function",
        function: { name: "desktop", arguments: args },
        extra_content: extra,
      },
    ],
  });
  assert.deepEqual(previews, []);
  assert.equal(stream.cancelled, 1);
  assert.equal(stream.response.body.locked, false);
});

test("streams accumulated display text across UTF-8 and CRLF boundaries", async () => {
  const stream = streaming();
  const previews = [];
  const read = readMessage(stream.response, undefined, (text) =>
    previews.push(text),
  );
  const text =
    ": keepalive\r\nid: update\r\n" +
    'data: {"choices": [\r\ndata: {"delta":{"content":"오늘"}}]}\r\n\r\n' +
    delta({ content: " 🌻" }, "stop").replaceAll("\n", "\r");
  for (const byte of Buffer.from(text)) stream.send([byte]);
  assert.deepEqual(await read, { role: "assistant", content: "오늘 🌻" });
  assert.deepEqual(previews, ["오늘", "오늘 🌻"]);
  assert.equal(stream.cancelled, 1);
});

test("a tool may finish with its final fragment in the same event", async () => {
  const data =
    event({ choices: [], usage: {} }) +
    delta(calls(tool(args)), "tool_calls") +
    "data: [DONE]\n\n";
  const message = await readMessage(response(data));
  assert.equal(message.tool_calls[0].function.arguments, args);
});

test("refuses partial, conflicting and failed tool streams", async () => {
  const pending = delta(calls(tool(args)));
  for (const data of [
    pending,
    pending + "data: [DONE]\n\n",
    pending + finish.trimEnd(),
    pending + delta({}, "length"),
    pending + delta({}, "stop"),
    pending + delta({}, "content_filter"),
    pending + delta({ refusal: "no" }, "tool_calls"),
    pending + delta({ error: "private" }, "tool_calls"),
    event({ id: "one", choices: [{ delta: calls(tool(args)) }] }) +
      event({
        id: "two",
        choices: [{ delta: {}, finish_reason: "tool_calls" }],
      }),
    pending + event({ error: { message: "private" }, choices: [] }) + finish,
    pending + "event: error\ndata: {}\n\n" + finish,
    pending + "data: private\n\n" + finish,
    pending + delta(calls({ index: 1 })) + finish,
    pending + delta(calls({ id: "call-2", index: 0 })) + finish,
    delta(calls(tool(args), tool(args))) + finish,
    delta(calls({ ...tool(args), type: "command" })) + finish,
    event({ choices: [{ index: 1, delta: calls(tool(args)) }] }) + finish,
    event({ choices: [{ delta: calls(tool(args)) }, { delta: {} }] }) + finish,
    delta(calls(tool('{"private":'))) + finish,
    delta(calls(tool("[]"))) + finish,
    delta(calls(tool({}))) + finish,
    delta(calls({ ...tool(args), id: "" })) + finish,
    delta({ content: "Text only" }, "tool_calls"),
  ]) {
    await assert.rejects(readMessage(response(data)), (error) => {
      assert.doesNotMatch(error.message, /private/);
      return true;
    });
  }
});

test("Stop cancels an idle reader and prevents a buffered finish from escaping", async () => {
  for (const waiting of [true, false]) {
    const controller = new AbortController();
    const stream = streaming();
    const read = readMessage(stream.response, controller.signal, () =>
      controller.abort(),
    );
    if (waiting) {
      stream.send(delta(calls(tool(args))));
      await new Promise(setImmediate);
      controller.abort();
    } else {
      stream.send(
        delta({ content: "Wait" }) + delta(calls(tool(args)), "tool_calls"),
      );
    }
    await assert.rejects(read, { name: "AbortError" });
    assert.equal(stream.cancelled, 1);
    assert.equal(stream.response.body.locked, false);
  }
});

test("an aborted stream read preserves the request deadline", async () => {
  const deadline = new AbortController();
  const response = new Response(
    new ReadableStream({
      start(controller) {
        deadline.signal.addEventListener("abort", () => {
          controller.error(new DOMException("aborted", "AbortError"));
        });
      },
    }),
    { headers },
  );
  const reading = readMessage(response, deadline.signal);
  deadline.abort(new DOMException("deadline", "TimeoutError"));
  await assert.rejects(reading, { name: "TimeoutError" });
  assert.equal(response.body.locked, false);
});

test("oversized streams stop before buffering an unterminated event", async () => {
  const stream = streaming();
  const read = readMessage(stream.response);
  stream.send("data: " + "x".repeat(1024 * 1024));
  await assert.rejects(read, /too large/);
  assert.equal(stream.cancelled, 1);
});

for (const Provider of [OpenRouter, Vercel]) {
  test(
    Provider.label + " runs a finished call before EOF and sends a fresh frame",
    async () => {
      const first = streaming(),
        next = streaming();
      const requests = [],
        actions = [],
        previews = [],
        answers = [];
      let frames = 0;
      const client = new Provider(
        "test",
        {
          model: "example",
          preferences: "",
          arm() {},
          status: (text) => previews.push(text),
          frame: async () => "screen-" + ++frames,
          observe: async (url) => "controls-" + url,
          act: async (steps) => {
            actions.push(steps);
          },
          done: (text) => answers.push(text),
          error: assert.fail,
        },
        async (_, { body }) => {
          requests.push(JSON.parse(body));
          return requests.length === 1 ? first.response : next.response;
        },
      );

      const turn = client.ask("Show more of this article");
      first.send(delta(calls(tool(args))));
      await new Promise(setImmediate);
      assert.equal(requests[0].stream, true);
      assert.deepEqual(actions, []);

      // Neither provider connection ever sends [DONE] or closes on its own.
      first.send(finish);
      await new Promise(setImmediate);
      assert.equal(first.cancelled, 1);
      assert.deepEqual(actions, [JSON.parse(args).steps]);
      assert.equal(requests[1].stream, true);
      const { messages } = requests[1];
      assert.equal(messages.at(-3).tool_calls[0].function.arguments, args);
      assert.equal(messages.at(-2).tool_call_id, "call-1");
      assert.equal(messages.at(-1).content.at(-1).image_url.url, "screen-2");
      assert.doesNotMatch(JSON.stringify(messages), /screen-1/);

      next.send(delta({ content: "All " }));
      await new Promise(setImmediate);
      assert.equal(previews.at(-1), "All ");
      assert.deepEqual(answers, []);
      next.send(delta({ content: "done" }, "stop"));
      await turn;
      assert.equal(next.cancelled, 1);
      assert.deepEqual(answers, ["All done"]);
      assert.equal(actions.length, 1);
    },
  );
}
