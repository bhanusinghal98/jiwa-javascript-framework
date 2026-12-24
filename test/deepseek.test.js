const test = require("node:test");
const assert = require("node:assert/strict");
const { DeepSeek, deepseekModels } = require("../app/deepseek");
const {
  availableKey,
  saveConfig,
  readKey,
  credentials,
  defaults,
} = require("../app/providers");

const base = "https://api.deepseek.com";
const json = (data) => Response.json(data);
const reply = (message) => json({ choices: [{ message }] });
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(s),
  decryptString: (b) => b.toString(),
};
function client(request, overrides = {}) {
  return new DeepSeek(
    "sk-deepseek",
    {
      model: defaults.deepseek,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: assert.fail,
      ...overrides,
    },
    request,
  );
}

test("DeepSeek gets the model, image and tool with thinking disabled", async () => {
  const answers = [];
  await client(
    async (url, options) => {
      assert.equal(url, base + "/chat/completions");
      assert.equal(options.redirect, "error");
      assert.equal(options.headers.Authorization, "Bearer sk-deepseek");
      const body = JSON.parse(options.body);
      assert.equal(body.model, "deepseek-flash");
      assert.equal(body.stream, true);
      assert.deepEqual(body.thinking, { type: "disabled" });
      assert.equal(body.parallel_tool_calls, undefined);
      assert.equal(body.messages.at(-1).content[1].type, "image_url");
      assert.equal(body.tools[0].function.name, "desktop");
      return reply({ content: "A browser window" });
    },
    { done: (answer) => answers.push(answer) },
  ).ask("What is on my screen?");
  assert.deepEqual(answers, ["A browser window"]);
});

test("DeepSeek's streamed tool call runs once after the stream completes", async () => {
  // Shaped like DeepSeek's SSE: a keep-alive comment, split arguments and
  // usage on the last content chunk instead of a separate usage event.
  const events = [
    ": keep-alive",
    { delta: { role: "assistant", content: "" } },
    {
      delta: {
        tool_calls: [
          {
            index: 0,
            id: "call_0",
            type: "function",
            function: { name: "desktop", arguments: '{"steps": [{"action"' },
          },
        ],
      },
    },
    {
      delta: {
        tool_calls: [
          {
            index: 0,
            function: { arguments: ': "click", "x": 867, "y": 844}]}' },
          },
        ],
      },
    },
    { delta: {}, finish_reason: "tool_calls", usage: true },
  ];
  const sse = events
    .map((e) =>
      typeof e === "string"
        ? e + "\n\n"
        : "data: " +
          JSON.stringify({
            choices: [
              { index: 0, delta: e.delta, finish_reason: e.finish_reason },
            ],
            ...(e.usage ? { usage: { prompt_tokens: 1253 } } : {}),
          }) +
          "\n\n",
    )
    .join("");
  const actions = [],
    answers = [];
  let calls = 0;
  await client(
    async () =>
      calls++
        ? reply({ content: "Saved" })
        : new Response(sse + "data: [DONE]\n\n", {
            headers: { "Content-Type": "text/event-stream" },
          }),
    {
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      done: (answer) => answers.push(answer),
    },
  ).ask("Click Save");
  assert.deepEqual(actions, [[{ action: "click", x: 867, y: 844 }]]);
  assert.deepEqual(answers, ["Saved"]);
});

test("DeepSeek failures name DeepSeek", async () => {
  const errors = [];
  for (const status of [401, 402, 429, 500])
    await client(async () => ({ ok: false, status }), {
      error: (message) => errors.push(message),
    }).ask("What is this?");
  assert.match(errors[0], /DeepSeek API key/);
  assert.match(errors[1], /DeepSeek needs more credits/);
  assert.match(errors[2], /DeepSeek rate limit/);
  assert.match(errors[3], /DeepSeek returned 500/);
});

test("model list keeps only image models and sends the key", async () => {
  const list = await deepseekModels("sk-deepseek", async (url, init) => {
    assert.equal(url, base + "/models");
    assert.equal(init.redirect, "error");
    assert.equal(init.headers.Authorization, "Bearer sk-deepseek");
    assert(init.signal);
    return json({
      data: [
        null,
        { id: 17, input_modalities: ["image"] },
        { id: "bad id", input_modalities: ["image"] },
        { id: "wrong-input", input_modalities: "image" },
        { id: "deepseek-v4-pro", input_modalities: ["text"] },
        { id: "deepseek-flash", input_modalities: ["text", "image"] },
        { id: "broken", input_modalities: {} },
        { id: "deepseek-chat" },
        { id: "deepseek-a-vision", input_modalities: ["image", "text"] },
      ],
    });
  });
  assert.deepEqual(list, [
    { id: "deepseek-a-vision" },
    { id: "deepseek-flash" },
  ]);
  await assert.rejects(
    deepseekModels("bad", async () => ({ ok: false, status: 401 })),
    /DeepSeek model list unavailable/,
  );
  assert.deepEqual(
    await deepseekModels("", () => assert.fail("no request without a key")),
    [],
  );
});

test("DeepSeek saves its own key and rejects keys for other services", () => {
  const prefs = {
    provider: "deepseek",
    key: "sk-0123456789abcdef",
    preferences: "",
    model: defaults.deepseek,
  };
  const before = { gatewaySecret: "vercel-secret" };
  const config = saveConfig(before, prefs, storage, {});
  assert.equal(config.gatewaySecret, before.gatewaySecret);
  assert.equal(readKey("deepseek", config, storage, {}), prefs.key);
  const env = { DEEPSEEK_API_KEY: "sk-env" };
  assert.equal(readKey("deepseek", config, storage, env), "sk-env");
  assert.deepEqual(credentials(config, env).deepseek, {
    saved: true,
    env: "DEEPSEEK_API_KEY",
  });
  for (const [key, message] of [
    ["sk-or-v1-abc", /OpenRouter/],
    ["vck_abc", /Vercel/],
    ["AIzaSyExample", /Google/],
    ["sk-proj-abc", /OpenAI/],
  ])
    assert.throws(
      () => saveConfig({}, { ...prefs, key }, storage, {}),
      message,
    );
  assert.throws(
    () => saveConfig({}, { ...prefs, key: "" }, storage, {}),
    /Enter your DeepSeek API key/,
  );
  const after = saveConfig(
    config,
    { ...prefs, key: "", remove: true },
    storage,
    {},
  );
  assert.equal(readKey("deepseek", after, storage, {}), "");
  assert.equal(after.gatewaySecret, before.gatewaySecret);
});

test("a DeepSeek key is detected last, after the existing services", () => {
  assert.equal(availableKey({}, { DEEPSEEK_API_KEY: "sk-x" }), "deepseek");
  assert.equal(
    availableKey({}, { DEEPSEEK_API_KEY: "sk-x", AI_GATEWAY_API_KEY: "vck_x" }),
    "vercel",
  );
});
