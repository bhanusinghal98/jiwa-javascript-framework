const test = require("node:test");
const assert = require("node:assert/strict");
const { TrustedRouter, trustedRouterModels } = require("../app/trustedrouter");
const {
  availableKey,
  defaults,
  readKey,
  saveConfig,
} = require("../app/providers");

const base = "https://api.trustedrouter.com/v1";
const model = defaults.trustedrouter;
const vision = (
  id,
  input = ["text", "image"],
  output = ["text"],
  parameters = ["tools"],
) => ({
  id,
  architecture: { input_modalities: input, output_modalities: output },
  supported_parameters: parameters,
});

test("the public catalog lists only compatible IDs, without credentials", async () => {
  const list = await trustedRouterModels(async (url, options) => {
    assert.equal(url, base + "/models");
    assert.equal(options.redirect, "error");
    assert.equal(options.headers, undefined);
    return Response.json({
      data: [
        vision(model),
        vision(model),
        vision("vendor/text-only", ["text"]),
        vision("vendor/image-output", ["image"], ["image"]),
        vision("vendor/no-tools", ["image"], ["text"], []),
        vision("vendor/batch:batch"),
        vision("bad id"),
        null,
      ],
    });
  });
  assert.deepEqual(list, [{ id: model }]);
  await assert.rejects(
    trustedRouterModels(async () => new Response(null, { status: 503 })),
    /TrustedRouter model list unavailable/,
  );
  await assert.rejects(
    trustedRouterModels(async () => Response.json({ data: {} })),
    /TrustedRouter model list unavailable/,
  );
});

test("TrustedRouter keeps its saved key separate from OpenRouter", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const before = {
    routerSecret: Buffer.from("sk-or-example").toString("base64"),
  };
  const prefs = { provider: "trustedrouter", model, preferences: "" };
  assert.throws(
    () =>
      saveConfig(
        before,
        { ...prefs, provider: "api", key: "sk-tr-v1-example" },
        storage,
        {},
      ),
    /Choose TrustedRouter for this key/,
  );
  const saved = saveConfig(
    before,
    { ...prefs, key: "synthetic-trustedrouter" },
    storage,
    {},
  );
  assert.equal(
    readKey("trustedrouter", saved, storage, {}),
    "synthetic-trustedrouter",
  );
  assert.equal(readKey("openrouter", saved, storage, {}), "sk-or-example");
  const removed = saveConfig(saved, { ...prefs, remove: true }, storage, {});
  assert.equal(readKey("trustedrouter", removed, storage, {}), "");
  assert.equal(readKey("openrouter", removed, storage, {}), "sk-or-example");
});

const trustedRouterEnv = { TRUSTEDROUTER_API_KEY: "synthetic-trustedrouter" };

test("a TrustedRouter key is discovered when it is the only configured key", () => {
  assert.equal(availableKey({}, trustedRouterEnv), "trustedrouter");
});

for (const [provider, keyVar] of [
  ["vercel", "AI_GATEWAY_API_KEY"],
  ["deepseek", "DEEPSEEK_API_KEY"],
]) {
  test(`a TrustedRouter key does not change the existing ${provider} fallback`, () => {
    assert.equal(
      availableKey({}, { ...trustedRouterEnv, [keyVar]: "synthetic-key" }),
      provider,
    );
  });
}

test("a TrustedRouter screen request streams using the separate bearer key", async () => {
  const replies = [];
  const client = new TrustedRouter(
    "synthetic-trustedrouter",
    {
      model,
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => "data:image/jpeg;base64,AA==",
      act: assert.fail,
      error: assert.fail,
      done: (reply) => replies.push(reply),
    },
    async (url, options) => {
      assert.equal(url, base + "/chat/completions");
      assert.equal(options.redirect, "error");
      assert.equal(
        options.headers.Authorization,
        "Bearer synthetic-trustedrouter",
      );
      const body = JSON.parse(options.body);
      assert.equal(body.model, model);
      assert.equal(body.stream, true);
      assert.equal(body.tools[0].function.name, "desktop");
      assert.equal(body.messages.at(-1).content[1].type, "image_url");
      return new Response(
        'data: {"choices":[{"index":0,"delta":{"content":"A browser window"},"finish_reason":"stop"}]}\n\n',
        { headers: { "Content-Type": "text/event-stream" } },
      );
    },
  );
  assert.equal(typeof client.speech.recognize, "function");
  await client.ask("What is on my screen?");
  assert.deepEqual(replies, ["A browser window"]);
});
