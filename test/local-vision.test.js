const test = require("node:test");
const assert = require("node:assert/strict");
const LocalVision = require("../app/local-vision");

const ok = (data) => ({ ok: true, json: async () => data });
const studioInfo = () =>
  ok({
    data: [
      {
        id: "Qwen 4+test",
        owned_by: "monstarx-studio",
        capabilities: { vision: true },
      },
    ],
  });

function setup(overrides = {}, request) {
  const errors = [];
  const done = [];
  const client = new LocalVision(
    null,
    {
      provider: "studio",
      model: "Qwen 4+test",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,YWJj",
      act: async () => {},
      done: (text) => done.push(text),
      error: (text) => errors.push(text),
      ...overrides,
    },
    request,
  );
  return { client, errors, done };
}

test("LocalVision surfaces clean errors for JSON null and non-JSON 200 responses", async () => {
  for (const [label, response, expected] of [
    ["null json", ok(null), /Missing local model response/],
    [
      "invalid json",
      {
        ok: true,
        json: async () => {
          throw new SyntaxError("Unexpected token <");
        },
      },
      /Invalid local model response/,
    ],
  ]) {
    const { client, errors, done } = setup({}, async (url) =>
      url.endsWith("/v1/models") ? studioInfo() : response,
    );
    await client.ask("describe");
    assert.equal(errors.length, 1, label);
    assert.match(errors[0], expected, label);
    assert.deepEqual(done, []);
  }
});

test("LocalVision explains a local model timeout instead of the abort message", async () => {
  const { client, errors, done } = setup({}, async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  });
  await client.ask("describe");
  assert.equal(errors.length, 1);
  assert.match(errors[0], /local model took more than 120 seconds/);
  assert.deepEqual(done, []);
});

for (const provider of ["ollama", "studio"]) {
  test(
    provider + " reports a timeout while reading a typed reply",
    async (t) => {
      const deadline = new AbortController();
      const timeout = AbortSignal.timeout;
      t.mock.method(AbortSignal, "timeout", (ms) =>
        ms === 120000 ? deadline.signal : timeout(ms),
      );
      let requestSignal;
      const { client, errors, done } = setup(
        { provider, model: provider === "studio" ? "Qwen 4+test" : "test" },
        async (url, options) => {
          if (url.endsWith("/v1/models")) return studioInfo();
          if (url.endsWith("/api/show"))
            return ok({ capabilities: ["vision"] });
          requestSignal = options.signal;
          return {
            ok: true,
            async json() {
              // The body reader can throw AbortError even when the combined
              // request signal still carries the original timeout reason.
              deadline.abort(new DOMException("deadline", "TimeoutError"));
              throw new DOMException("aborted", "AbortError");
            },
          };
        },
      );
      await client.ask("Describe this page");
      assert.equal(requestSignal.reason, deadline.signal.reason);
      assert.equal(errors.length, 1);
      assert.match(errors[0], /local model took more than 120 seconds/);
      assert.deepEqual(done, []);
    },
  );
}

test("LocalVision accepts completed replies with or without a stop reason", async () => {
  const message = { content: "[120,190]" };
  for (const reply of [
    { message, done: true, done_reason: "stop" },
    { message, done: true },
    { choices: [{ message, finish_reason: "stop" }] },
    { choices: [{ message }] },
  ]) {
    const provider = reply.choices ? "studio" : "ollama";
    const { client } = setup({ provider }, async () => ok(reply));
    const result = await client.complete(
      [],
      true,
      new AbortController().signal,
    );
    assert.equal(result, message.content);
  }
});

test("LocalVision ignores parseable steps when generation stopped early", async () => {
  const message = {
    content: JSON.stringify({
      answer: "",
      steps: [{ action: "scroll", dy: 90 }],
    }),
  };
  for (const reply of [
    { message, done: false },
    { message, done: true, done_reason: "length" },
    { choices: [{ message, finish_reason: "length" }] },
    { choices: [{ message, finish_reason: null }] },
    { choices: [{ message, finish_reason: "content_filter" }] },
  ]) {
    const actions = [];
    let frames = 0;
    const { client, errors, done } = setup(
      {
        ...(reply.choices ? {} : { provider: "ollama", model: "test" }),
        frame: async () => {
          frames++;
          return "data:image/jpeg;base64,YWJj";
        },
        act: async (steps) => actions.push(steps),
      },
      async (url) => {
        if (url.endsWith("/v1/models")) return studioInfo();
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        return frames === 1 ? ok(reply) : ok(null);
      },
    );
    await client.ask("show more");
    assert.deepEqual(actions, []);
    assert.equal(frames, 1);
    assert.deepEqual(done, []);
    assert.deepEqual(errors, [
      "The local model stopped before finishing its reply.",
    ]);
  }
});

test("LocalVision rejects missing or malformed screen frames cleanly", async () => {
  for (const badFrame of [null, "", "not-a-data-url"]) {
    const { client, errors } = setup(
      {
        provider: "ollama",
        model: "qwen3-vl:2b-instruct",
        frame: async () => badFrame,
      },
      async (url) => {
        if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
        assert.fail("should not call /api/chat without a valid screen image");
      },
    );
    await client.ask("describe");
    assert.equal(errors.length, 1);
    assert.match(errors[0], /Missing screen image/);
  }
});

test("closed LocalVision client ignores ask, audio, and repeated fail calls", async () => {
  let requests = 0;
  const { client, errors } = setup({}, async () => {
    requests++;
    return studioInfo();
  });
  client.close();
  await client.ask("describe");
  for (let i = 0; i < 20; i++) client.audio(Buffer.alloc(640, 20));
  client.fail("late error");
  assert.equal(requests, 0);
  assert.deepEqual(errors, []);
});

test("LocalVision gives the model one retry when Opensky rejects its steps", async () => {
  const replies = [
    { answer: "", steps: [{ action: "open", text: "YouTube" }] },
    { answer: "", steps: [{ action: "open", text: "Safari" }] },
    { answer: "Opened", steps: [] },
  ];
  const prompts = [];
  const acted = [];
  const { client, errors, done } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url, init) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      const { messages } = JSON.parse(init.body);
      prompts.push(messages.at(-1).content);
      return ok({ message: { content: JSON.stringify(replies.shift()) } });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, ["Opened"]);
  assert.deepEqual(acted, [[{ action: "open", text: "browser" }]]);
  assert.match(
    prompts[1],
    /rejected those steps before running them: Unsupported app/,
  );
});

test("LocalVision stops after a second rejected batch without acting", async () => {
  const acted = [];
  const { client, errors } = setup(
    {
      provider: "ollama",
      model: "qwen3-vl:2b-instruct",
      act: async (steps) => acted.push(steps),
    },
    async (url) => {
      if (url.endsWith("/api/show")) return ok({ capabilities: ["vision"] });
      return ok({
        message: {
          content: JSON.stringify({
            answer: "",
            steps: [{ action: "open", text: "YouTube" }],
          }),
        },
      });
    },
  );
  await client.ask("open youtube");
  assert.deepEqual(acted, []);
  assert.deepEqual(errors, ["Unsupported app"]);
});

test("LocalVision keeps a cancelled turn silent and translates timeouts", async () => {
  const timedOut = async (url) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    throw new DOMException(
      "The operation was aborted due to timeout",
      "TimeoutError",
    );
  };
  const { translate } = require("../app/i18n");
  const zh = setup(
    { tr: (text, values) => translate("zh-Hans", text, values) },
    timedOut,
  );
  await zh.client.ask("describe");
  assert.deepEqual(zh.errors, [
    "本地模型超过 120 秒未回复。请换用更小的模型或缩短请求。",
  ]);

  const { client, errors, done } = setup({}, async (url, options) => {
    if (url.endsWith("/v1/models")) return studioInfo();
    client.interrupt();
    assert.equal(options.signal.aborted, true);
    return timedOut(url);
  });
  await client.ask("describe");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, []);
});

// The private model on this computer, with scripted replies and no server.
function onDevice(replies, overrides) {
  const requests = [];
  const actions = [];
  const { client, errors, done } = setup(
    {
      provider: "here",
      model: "qwen3-vl-2b",
      server: async () => "http://127.0.0.1:1/secret",
      act: async (steps) => void actions.push(...steps),
      ...overrides,
    },
    async (url, options) => {
      requests.push({ url, ...JSON.parse(options.body) });
      const content = replies.shift();
      assert.notEqual(content, undefined, "One request too many");
      return ok({
        choices: [
          {
            finish_reason: "stop",
            message: {
              content:
                typeof content === "string" ? content : JSON.stringify(content),
            },
          },
        ],
      });
    },
  );
  return { client, errors, done, requests, actions };
}

test("a question to the private model is answered and can never click", async () => {
  // Even a reply that looks like an action stays words on the screen.
  const click = '{"steps":[{"action":"click","x":500,"y":500}]}';
  const { client, errors, done, requests, actions } = onDevice([
    { kind: "question" },
    click,
  ]);
  await client.ask("Where did I go over budget?");
  assert.deepEqual(errors, []);
  assert.deepEqual(done, [click]);
  assert.deepEqual(actions, []);
  // Sorting the words doesn't need a picture. Answering does.
  const pictures = requests.map((r) =>
    JSON.stringify(r.messages).includes("image_url"),
  );
  assert.deepEqual(pictures, [false, true]);
  assert(requests.every((r) => r.url.startsWith("http://127.0.0.1:1/secret/")));
});

test("the private model never repeats a click, or claims that it worked", async () => {
  const step = {
    steps: [{ action: "click", x: 500, y: 500, effect: "none" }],
  };
  const { client, errors, done, actions } = onDevice([
    { kind: "task" },
    step,
    { steps: [{ ...step.steps[0], x: 510, y: 495 }] },
  ]);
  await client.ask("Open the Share menu");
  assert.deepEqual(errors, []);
  assert.equal(actions.length, 1);
  assert.match(done[0], /can’t tell if it’s finished/);
});

test("the private model finishes when it says so", async () => {
  const { client, done, actions } = onDevice([
    { kind: "task" },
    { steps: [{ action: "scroll", dy: 600, effect: "none" }] },
    { answer: "Done" },
  ]);
  await client.ask("Go down a bit on this page");
  assert.equal(actions.length, 1);
  assert.deepEqual(done, ["Done"]);
});

test("stopping the private model while it sorts prevents everything after it", async () => {
  let client;
  const setupResult = onDevice([{ kind: "task" }], {
    server: async () => {
      if (client.stopNow) client.close();
      client.stopNow = true;
      return "http://127.0.0.1:1/secret";
    },
  });
  ({ client } = setupResult);
  await client.ask("Open the Share menu");
  assert.deepEqual(setupResult.actions, []);
  assert.deepEqual(setupResult.done, []);
  assert.deepEqual(setupResult.errors, []);
});
