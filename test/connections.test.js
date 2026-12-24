const test = require("node:test");
const assert = require("node:assert/strict");
const { checkKey, inspectServer } = require("../app/connections");
const { normalizeBaseUrl } = require("../app/gateway-url");
const { setOption } = require("../app/options");
const { defaults, liveModels } = require("../app/providers");
const ai = require("../app/ai");

test("a key is recognized without sending it, and shared beginnings are asked about", () => {
  const { recognize } = ai;
  assert.equal(recognize(" sk-proj-abc\n").service, "OpenAI");
  assert.equal(recognize("AIzaSynthetic").service, "Google");
  assert.equal(recognize("AQ.synthetic").service, "Google");
  assert.equal(recognize("sk-or-v1-abc").service, "OpenRouter");
  assert.equal(recognize("vck_abc").service, "Vercel");
  assert.equal(recognize("sk-tr-v1-abc").service, "TrustedRouter");
  assert.deepEqual(recognize("sk-0123456789").ask, ["OpenAI", "DeepSeek"]);
  assert.deepEqual(recognize("hello"), { unknown: false });
  assert.deepEqual(recognize("not a key at all"), { unknown: true });
});

test("every suggested model belongs to a connection the app can open", () => {
  for (const service of ai.services) {
    for (const model of service.models) {
      assert(Object.hasOwn(defaults, model.connection), model.id);
      if (model.live && model.connection !== "api")
        assert(liveModels[model.connection].includes(model.id), model.id);
    }
    // The suggestion in Settings is also what a saved key starts with.
    const first = service.models[0];
    assert.equal(defaults[first.connection], first.id);
  }
  assert.equal(ai.livePair("openai").live.connection, "api");
  assert.equal(ai.livePair("gemini").quiet.id, "gemini-4-neon");
  assert.equal(ai.livePair("deepseek"), null);
});

test("checking a key sends it to its own service and never repeats it in errors", async () => {
  const hosts = {
    openai: "api.openai.com",
    api: "api.openai.com",
    gemini: "generativelanguage.googleapis.com",
    google: "generativelanguage.googleapis.com",
    openrouter: "openrouter.ai",
    routerlive: "openrouter.ai",
    vercel: "ai-gateway.vercel.sh",
    deepseek: "api.deepseek.com",
    trustedrouter: "api.trustedrouter.com",
  };
  for (const [id, host] of Object.entries(hosts)) {
    const answer = (status) => async (url, init) => {
      assert.equal(new URL(url).host, host);
      assert(!url.includes("synthetic-key"));
      assert.equal(init.redirect, "error");
      assert(JSON.stringify(init.headers).includes("synthetic-key"));
      return new Response("synthetic-key", { status });
    };
    await checkKey(id, "mock/model", "synthetic-key", answer(200));
    for (const status of [401, 429, 500])
      await assert.rejects(
        checkKey(id, "mock/model", "synthetic-key", answer(status)),
        (error) => !error.message.includes("synthetic-key") && !!error.text,
      );
    await assert.rejects(
      checkKey(id, "mock/model", "synthetic-key", async () => {
        throw Error("Bad header synthetic-key");
      }),
      /^Error: Couldn’t reach/,
    );
  }
});

test("an unencrypted server address must be on this computer or the home network", () => {
  for (const url of [
    "http://127.0.0.1:8080/v1",
    "http://192.168.1.20:8080/v1",
    "http://10.0.0.4/v1",
    "http://172.20.0.4/v1",
    "http://studio.local:1234/v1",
    "http://[fd00::1]:8080/v1",
    "https://gateway.example.com/v1",
  ])
    assert.equal(normalizeBaseUrl(url), url);
  for (const url of [
    "http://gateway.example.com/v1",
    "http://172.32.0.4/v1",
    "http://192.168.1.20.example.com/v1",
    "http://169.254.169.254/v1",
    "http://11.0.0.1/v1",
    "http://[2001:db8::1]/v1",
  ])
    assert.throws(() => normalizeBaseUrl(url), /https/);
});

test("a server’s models are offered only after seeing a test picture", async () => {
  const asked = [];
  const result = await inspectServer(
    "http://192.168.1.20:8080/v1/",
    "",
    async (url, init) => {
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.Authorization, undefined);
      if (url.endsWith("/models"))
        return Response.json({
          data: [
            { id: "text-only" },
            { id: "nomic-embed-text" },
            { id: "qwen3-vl" },
            { id: 4 },
          ],
        });
      const { model } = JSON.parse(init.body);
      asked.push(model);
      return Response.json({
        choices: [
          {
            message: {
              content: model === "qwen3-vl" ? "Red, blue." : "No idea",
            },
          },
        ],
      });
    },
  );
  assert.deepEqual(asked, ["qwen3-vl", "text-only"]);
  assert.deepEqual(result.models, [
    { id: "qwen3-vl", sees: true },
    { id: "text-only", sees: false },
  ]);
  assert.equal(result.open, true);
  await assert.rejects(
    inspectServer("https://gateway.example.com/v1", "bad", async () =>
      Response.json({}, { status: 401 }),
    ),
    /needs a key/,
  );
  await assert.rejects(
    inspectServer("https://gateway.example.com/v1", "", async () => {
      throw Error("offline");
    }),
    /No answer/,
  );
});

test("only real private IPv6 ranges work without encryption", async () => {
  const reached = [];
  const inspect = (host) =>
    inspectServer(`http://${host}:8080/v1`, "", async (url) => {
      reached.push(url);
      return Response.json({}, { status: 401 });
    });
  for (const host of [
    "[fc00::1]",
    "[fdff:ffff::1]",
    "[fd12:3456:789a:1::1]",
    "[fe80::1]",
    "[febf::1]",
    "[FE80:0:0:0:0:0:0:1]",
  ])
    await assert.rejects(inspect(host), /needs a key/, host);
  assert.equal(reached.length, 6);
  for (const host of [
    "[fc::1]",
    "[fd::1]",
    "[00fd::1]",
    "[fd1::1]",
    "[fe8::1]",
    "[fbff::1]",
    "[fe00::1]",
    "[fe7f::1]",
    "[fec0::1]",
    "[2001:db8::fd00]",
    "[::fd00:1]",
  ])
    await assert.rejects(inspect(host), /https:/, host);
  assert.equal(reached.length, 6);
});

test("a bare Azure address is tested on the route it will use", async () => {
  const urls = [];
  const root = "https://example.openai.azure.com";
  const result = await inspectServer(root, "synthetic", async (url) => {
    urls.push(url);
    return Response.json(
      url.endsWith("/models")
        ? { data: [{ id: "gpt-vision" }] }
        : { choices: [{ message: { content: "Red, blue" } }] },
    );
  });
  assert.deepEqual(urls, [
    root + "/openai/v1/models",
    root + "/openai/v1/chat/completions",
  ]);
  assert.equal(result.root, root);
});

test("one setting changes at a time and unknown values are refused", () => {
  const config = { reviewMode: "all", secret: "kept" };
  assert.deepEqual(setOption(config, "reviewMode", "matters"), {
    reviewMode: "matters",
    secret: "kept",
  });
  for (const [name, value] of [
    ["reviewMode", "clicks"],
    ["reviewMode", "anything"],
    ["secret", "x"],
    ["provider", "api"],
    ["__proto__", {}],
    ["voice", "yes"],
    ["language", "nope"],
    ["preferences", "x".repeat(3001)],
    ["show", "nowhere"],
  ])
    assert.throws(() => setOption(config, name, value));
});
