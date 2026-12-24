const { test } = require("node:test");
const assert = require("node:assert/strict");
const Ollama = require("../app/local-vision");
const { endpoint } = require("../app/local-services");
function setup(replies, overrides = {}) {
  const calls = [],
    events = [];
  const client = new Ollama(
    null,
    {
      model: "test",
      preferences: "",
      arm() {},
      cancel() {},
      status() {},
      done: (s) => events.push(s),
      frame: async () => "data:image/jpeg;base64,abc",
      act: async (s) => {
        events.push(s);
      },
      error: (s) => events.push(s),
      ...overrides,
    },
    async (url, opts) => {
      if (url.endsWith("/api/show"))
        return { ok: true, json: async () => ({ capabilities: ["vision"] }) };
      if (url.endsWith("/v1/models"))
        return Response.json({
          data: [{ id: "test", owned_by: "monstarx-studio" }],
        });
      const studio = overrides.provider === "studio";
      assert.equal(
        url,
        studio
          ? endpoint("studio") + "/v1/chat/completions"
          : "http://127.0.0.1:11434/api/chat",
      );
      assert.equal(opts.redirect, "error");
      calls.push(JSON.parse(opts.body));
      const content = JSON.stringify(replies.shift());
      const message = { content };
      return Response.json(studio ? { choices: [{ message }] } : { message });
    },
  );
  return { client, calls, events };
}
test("local vision rejects a blank answer when no steps ran", async () => {
  for (const provider of ["ollama", "studio"]) {
    for (const replies of [
      [{ answer: "", steps: [] }],
      [{ answer: "   ", steps: [] }],
      [
        { answer: "", steps: [{ action: "open", text: "YouTube" }] },
        { answer: "", steps: [] },
      ],
    ]) {
      const { client, events } = setup(replies, { provider });
      await client.ask("Describe this page");
      assert.deepEqual(events, ["Missing local model response."]);
      assert.deepEqual(client.history, []);
    }
  }
});
test("local vision can finish without text after running steps", async () => {
  const steps = [{ action: "scroll", dy: 200 }];
  const { client, events } = setup([
    { answer: "", steps },
    { answer: "", steps: [] },
  ]);
  await client.ask("Scroll down");
  assert.deepEqual(events, [steps, "Done"]);
});
test("local vision sends only the latest frame and validates action feedback", async () => {
  const steps = [{ action: "scroll", dy: 300 }];
  const { client, calls, events } = setup([
    { answer: "", steps },
    { answer: "At the next heading", steps: [] },
  ]);
  await client.ask("scroll");
  assert.equal(calls.length, 2);
  assert.deepEqual(
    calls[1].messages.filter((m) => m.images).map((m) => m.images),
    [["abc"]],
  );
  assert.deepEqual(events, [steps, "At the next heading"]);
  assert(!client.history.some((m) => m.images));
});
test("Ollama and Studio attach hints to the current image only", async () => {
  for (const provider of ["ollama", "studio"]) {
    const frames = [
      "data:image/jpeg;base64,AA==",
      "data:image/jpeg;base64,AQ==",
    ];
    const { client, calls, events } = setup(
      [
        { answer: "", steps: [{ action: "scroll", dy: 300 }] },
        { answer: "Done", steps: [] },
      ],
      {
        provider,
        frame: async () => frames[calls.length],
        observe: async (frame) =>
          frame === frames[0] ? "first controls" : "updated controls",
      },
    );
    await client.ask("read");
    assert.equal(calls.length, 2);
    for (const [index, { messages }] of calls.entries()) {
      const user = messages.at(-1);
      const hint = index ? "updated controls" : "first controls";
      if (provider === "studio") {
        assert.equal(user.content[0].image_url.url, frames[index]);
        assert.ok(user.content[1].text.startsWith(hint + "\n"));
      } else {
        assert.deepEqual(user.images, [frames[index].split(",")[1]]);
        assert.ok(user.content.startsWith(hint + "\n"));
      }
    }
    assert(!JSON.stringify(calls[1]).includes("first controls"));
    assert.deepEqual(client.history, [
      { role: "user", content: "read" },
      { role: "assistant", content: "Done" },
    ]);
    assert.equal(events.at(-1), "Done");
  }
});

test("local vision discards a late hint after Stop", async () => {
  const late = Promise.withResolvers();
  let observed = false;
  const { client, calls, events } = setup([], {
    observe: () => {
      observed = true;
      return late.promise;
    },
  });
  const pending = client.ask("look");
  await new Promise(setImmediate);
  assert(observed);
  client.close();
  late.resolve("late controls");
  await pending;
  assert.deepEqual([calls, events], [[], []]);
});

test("a local voice point can finish before screen capture or model use", async () => {
  const transcript = "Point to the Play button";
  const { client, calls, events } = setup([], {
    frame: assert.fail,
    point: async (text) => text === transcript,
  });
  await client.ask(null, "voice", {
    result: Promise.resolve(transcript),
    controller: new AbortController(),
  });
  assert.deepEqual([calls, events], [[], ["Marked"]]);
});

test("Chinese pointing stays label-only on local vision fallback", async () => {
  for (const provider of ["ollama", "studio"]) {
    const options = { provider, language: "zh-Hant" };
    const click = setup(
      [{ answer: "", steps: [{ action: "click", x: 502, y: 193 }] }],
      options,
    );
    await click.client.ask("指出静音按钮");
    assert.deepEqual(click.events, ["I couldn’t locate that control."]);
    const { client, events } = setup([[502, 193]], options);
    await client.ask("指出靜音按鈕。");
    assert.deepEqual(events, [
      [{ action: "label", text: "靜音按鈕", x: 502, y: 193 }],
      "Marked · 靜音按鈕",
    ]);
  }
});
test("local vision turns off thinking so the token budget goes to the answer", async () => {
  const { client, calls, events } = setup([
    [502, 193],
    { answer: "Blue", steps: [] },
  ]);
  await client.ask("point to the Permissions tab");
  await client.ask("what color is it?");
  assert.deepEqual(
    calls.map((c) => c.think),
    [false, false],
  );
  assert.deepEqual(events, [
    [{ action: "label", text: "Permissions tab", x: 502, y: 193 }],
    "Marked · Permissions tab",
    "Blue",
  ]);
});
test("local vision rejects unsupported model actions without executing them", async () => {
  const { client, calls, events } = setup([
    { answer: "", steps: [{ action: "shell" }] },
    { answer: "", steps: [{ action: "shell" }] },
  ]);
  await client.ask("look");
  assert.deepEqual(events, ["Unsupported action"]);
  // One retry that names the reason, then the error.
  assert.equal(calls.length, 2);
  assert.match(
    calls[1].messages.at(-1).content,
    /rejected those steps before running them: Unsupported action/,
  );
});
test("discard late local results after manual takeover", async () => {
  const { client, calls, events } = setup([]);
  const turn = client.ask("look");
  client.interrupt();
  await turn;
  assert.deepEqual([calls, events], [[], []]);
});
