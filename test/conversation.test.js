const test = require("node:test");
const assert = require("node:assert/strict");
const { conversation } = require("../app/conversation");
const { CustomGateway } = require("../app/vercel");
const LocalVision = require("../app/local-vision");

const prior = [
  { role: "user", content: "Compare a ferry and a train." },
  { role: "assistant", content: "The train is faster." },
];
const question = "No, I meant the ferry. Why is it slower?";

function setup(Client, request, extra = {}) {
  const frames = [],
    actions = [],
    answers = [],
    errors = [],
    hints = [];
  const client = new Client(
    "",
    {
      baseUrl: "https://gateway.example.com/v1",
      model: "sample:vision",
      preferences: "Answer in French.",
      arm() {},
      cancel() {},
      status() {},
      frame: async () => {
        frames.push("capture");
        return "data:image/jpeg;base64,AA==";
      },
      observe: async () => {
        hints.push("read");
        return "Unrelated banner";
      },
      act: async (steps) => actions.push(steps),
      done: (t) => answers.push(t),
      error: (t) => errors.push(t),
      ...extra,
    },
    request,
  );
  return { client, frames, actions, answers, errors, hints };
}
const reply = (message) => Response.json({ choices: [{ message }] });

test("only explicit follow-ups with history take the conversation path", () => {
  for (const text of [
    "What did I just ask?",
    "Which one did you recommend?",
    "Do you remember what we discussed?",
    "Why did you misunderstand me?",
    "That’s not what I meant.",
    question,
  ]) {
    assert.equal(conversation(text, [], ""), undefined);
    assert.deepEqual(conversation(text, prior, "").slice(1), [
      ...prior,
      { role: "user", content: text },
    ]);
  }
  for (const text of [
    "Which one?",
    "Where is the ferry?",
    "What did I say about this screen?",
    "No, I meant the second button.",
    "No, I meant the ferry. Click it.",
    "What did I ask? Open the calendar.",
    "Explain this diagram.",
    "No, I meant the error on the left.",
  ])
    assert.equal(conversation(text, prior, ""), undefined, text);
});

test("a spoken correction uses the last exchange, then a visual request gets a fresh observation", async () => {
  const requests = [];
  const f = setup(CustomGateway, async (url, options) => {
    if (url.endsWith("/health")) return Response.json({ status: "ok" });
    if (url.endsWith("/inference")) return Response.json({ text: question });
    requests.push(JSON.parse(options.body));
    return reply({
      content: [
        prior[1].content,
        "It makes more stops.",
        "The heading is Tours.",
      ][requests.length - 1],
    });
  });
  await f.client.ask(prior[0].content);
  await f.client.ask(null, "data:audio/wav;base64,YXVkaW8=");
  await f.client.ask("Read the page heading.");
  assert.deepEqual(f.errors, []);
  assert.equal(requests.length, 3);
  const turn = requests[1];
  assert.deepEqual(turn.messages.slice(1), [
    ...prior,
    { role: "user", content: "No, I meant the ferry. Why is it slower" },
  ]);
  assert.match(turn.messages[0].content, /Answer in French/);
  assert.equal("tools" in turn, false);
  assert.doesNotMatch(
    JSON.stringify(turn),
    /image_url|Unrelated banner|input_audio/,
  );
  assert.equal(f.frames.length, 2);
  assert.equal(f.hints.length, 2);
  assert.equal(requests[2].tools[0].function.name, "desktop");
  assert.equal(requests[2].messages.at(-1).content.at(-1).type, "image_url");
  assert.equal(requests[2].messages.at(-2).content, "It makes more stops.");
  assert.deepEqual(f.actions, []);
});

test("a tool response to a discussion cannot dispatch input", async () => {
  const f = setup(CustomGateway, async () =>
    reply({
      role: "assistant",
      tool_calls: [
        {
          type: "function",
          id: "unexpected",
          function: {
            name: "desktop",
            arguments: JSON.stringify({ steps: [{ action: "wait" }] }),
          },
        },
      ],
    }),
  );
  f.client.history = prior.slice();
  await f.client.ask(question);
  assert.deepEqual(f.errors, ["Unsupported tool request."]);
  assert.deepEqual([f.frames, f.actions, f.answers], [[], [], []]);
});

test("a superseded answer cannot overwrite a newer one", async () => {
  const pending = Promise.withResolvers();
  let count = 0;
  const f = setup(CustomGateway, async () =>
    ++count === 1 ? pending.promise : reply({ content: "New answer" }),
  );
  f.client.history = prior.slice();
  const old = f.client.ask(question);
  await f.client.ask("What did I ask?");
  pending.resolve(reply({ content: "Late answer" }));
  await old;
  assert.deepEqual(f.errors, []);
  assert.deepEqual(f.answers, ["New answer"]);
  assert.equal(f.client.history.at(-1).content, "New answer");
  assert.equal(f.client.history.length, 4);
});

test("Ollama and Studio still check the model and return ordinary text without action parsing", async () => {
  for (const provider of ["ollama", "studio"]) {
    const calls = [];
    const f = setup(
      LocalVision,
      async (url, options) => {
        calls.push(url);
        if (url.endsWith("/api/show"))
          return Response.json({ capabilities: ["vision"] });
        if (url.endsWith("/v1/models"))
          return Response.json({
            data: [{ owned_by: "monstarx-studio", id: "sample:vision" }],
          });
        const body = JSON.parse(options.body);
        assert.equal("format" in body, false);
        assert.deepEqual(body.messages.slice(1), [
          ...prior,
          { role: "user", content: question },
        ]);
        const message = { content: "The ferry crosses the bay." };
        return provider === "studio"
          ? reply(message)
          : Response.json({ done: true, message });
      },
      { provider },
    );
    f.client.history = prior.slice();
    await f.client.ask(question);
    assert.equal(calls.length, 2);
    assert.deepEqual(f.errors, []);
    assert.deepEqual(f.answers, ["The ferry crosses the bay."]);
    assert.deepEqual([f.frames, f.actions, f.hints], [[], [], []]);
  }
});
