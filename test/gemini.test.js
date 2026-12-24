const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { setImmediate: flush } = require("node:timers/promises");
const { Gemini } = require("../app/gemini");
const { translate } = require("../app/i18n");
const { typeWindowsText } = require("../app/input-guard");
const {
  defaults,
  saveConfig,
  credentials,
  readKey,
} = require("../app/providers");

const image = "data:image/jpeg;base64,";
const blue = image + "Ymx1ZQ==",
  red = image + "cmVk";
const label = [{ action: "label", x: 500, y: 500, text: "Red" }];
const call = { id: "one", name: "desktop", args: { steps: label } };
class Socket extends EventEmitter {
  readyState = 0;
  sent = [];
  constructor(url, options) {
    super();
    this.url = url;
    this.headers = options.headers;
  }
  open() {
    this.readyState = 1;
    this.emit("open");
  }
  send(json) {
    assert.equal(this.readyState, 1);
    this.sent.push(JSON.parse(json));
  }
  message(event) {
    this.emit("message", Buffer.from(JSON.stringify(event)));
  }
  close() {
    this.readyState = 3;
    this.emit("close", 1000);
  }
}
function setup(t, provider = "gemini", options = {}) {
  const actions = [],
    answers = [],
    errors = [],
    status = [];
  let cancelled = 0;
  const bot = new Gemini(
    provider === "gemini" ? "google-test" : "sk-or-test",
    {
      provider,
      model: defaults[provider],
      preferences: "test preferences",
      frame: async () => blue,
      arm() {},
      cancel() {
        cancelled++;
      },
      status: (s) => status.push(s),
      done: (s) => answers.push(s),
      error: (s) => errors.push(s),
      act: async (steps) => {
        actions.push(steps);
        return "Executed";
      },
      ...options,
    },
    Socket,
  );
  t.after(() => bot.close());
  return { bot, actions, answers, errors, status, cancelled: () => cancelled };
}
async function start(bot) {
  const ready = bot.voiceReady();
  const ws = bot.ws;
  ws.open();
  if (!bot.direct) ws.message({ type: "session.created" });
  assert.equal(ws.sent.length, 1);
  ws.message(bot.direct ? { setupComplete: {} } : { type: "session.updated" });
  await ready;
  return ws;
}
test("Gemini routes PCM only during active voice turns and interrupts queued audio", async (t) => {
  const played = [],
    heard = [];
  let stopped = 0;
  const { bot, answers, errors } = setup(t, "gemini", {
    playAudio: (b) => played.push(b),
    stopAudio: () => stopped++,
    heard: (s) => heard.push(s),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  const pcm = Buffer.alloc(640, 20);
  const part = (mimeType, data = pcm.toString("base64")) => ({
    inlineData: { mimeType, data },
  });
  const modelTurn = {
    parts: [
      part("image/jpeg"),
      part("audio/pcm;rate=24000", "AQ=="),
      part("audio/pcm;rate=24000"),
    ],
  };
  ws.message({ serverContent: { modelTurn } });
  assert.equal(played.length, 0);
  ws.message({ serverContent: { inputTranscription: { text: "what " } } });
  ws.message({
    serverContent: { inputTranscription: { text: "color?" }, modelTurn },
  });
  assert.deepEqual(played, [pcm]);
  assert.deepEqual(heard, ["what ", "what color?"]);
  ws.message({
    serverContent: { outputTranscription: { text: "red" }, turnComplete: true },
  });
  ws.message({
    serverContent: {
      interrupted: true,
      inputTranscription: { text: "next question" },
    },
  });
  assert.equal(stopped, 1);
  assert.equal(bot.turn.heard, "next question");
  assert.deepEqual(answers, ["red"]);
  assert.deepEqual(errors, []);
});
test("unacknowledged speech gives feedback once, and silence never authorizes actions", async (t) => {
  let missed = 0;
  const { bot, actions } = setup(t, "gemini", { missed: () => missed++ });
  const ws = await start(bot);
  const blocks = (count, level = 0) => {
    for (let i = 0; i < count; i++) bot.audio(Buffer.alloc(640, level));
  };
  blocks(400);
  assert.equal(missed, 0);
  blocks(10, 9);
  blocks(299);
  assert.equal(missed, 0);
  blocks(305);
  assert.equal(missed, 1);
  ws.message({ toolCall: { functionCalls: [call] } });
  assert.deepEqual(actions, []);
  blocks(12, 12);
  await bot.receive({
    spoken: true,
    transcript: "hello",
    delta: "Hi",
    done: true,
  });
  blocks(350);
  assert.equal(missed, 1);
});
test("empty Live response reports missed and the next request still works", async (t) => {
  let missed = 0;
  const { bot, actions, answers } = setup(t, "gemini", {
    missed: () => missed++,
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await bot.receive({
    spoken: true,
    transcript: "hello",
    audio: [Buffer.alloc(16)],
    done: true,
  });
  assert.equal(missed, 1);
  assert.equal(bot.turn, null);
  assert.deepEqual(answers, []);
  ws.message({
    serverContent: {
      inputTranscription: { text: "test" },
      outputTranscription: { text: "yes" },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["yes"]);
  assert.deepEqual(actions, []);
});
test("first voice action waits for its screen and accepts a single follow-up completion", async (t) => {
  let resolve;
  const { bot, actions, answers, errors } = setup(t, "gemini", {
    frame: () => new Promise((r) => (resolve = r)),
  });
  await start(bot);
  bot.audio(Buffer.alloc(640));
  await bot.receive({ spoken: true, transcript: "show me red" });
  const first = bot.receive({ calls: [call] });
  assert.equal(actions.length, 0);
  bot.screen.frame = async () => blue;
  resolve(blue);
  await first;
  assert.equal(actions.length, 1);
  await bot.receive({ delta: "Here.", done: true });
  assert.deepEqual(answers, ["Here."]);
  assert.equal(bot.turn, null);
  assert.deepEqual(errors, []);
});
test(
  "Gemini maps a generic close to the spoken window without sending a shortcut",
  { skip: process.platform === "linux" },
  async (t) => {
    const { bot, actions } = setup(t);
    await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    for (const step of [
      { action: "click", x: 990, y: 12 },
      { action: "press", text: "Alt+F4" },
    ]) {
      await bot.receive({ spoken: true, transcript: "Chrome band kar de" });
      assert.equal(actions.length, step.action === "click" ? 0 : 1);
      await bot.receive({
        calls: [{ id: step.action, name: "desktop", args: { steps: [step] } }],
      });
      assert.deepEqual(actions.at(-1), [
        { action: "close_window", text: "chrome" },
      ]);
      assert.equal(bot.turn, null);
    }
  },
);
test(
  "Gemini prepares on partial speech but closes only the requested tabs once",
  { skip: process.platform === "linux" },
  async (t) => {
    let prepared = false;
    const { bot, actions, errors } = setup(t, "gemini", {
      prepareTabs: () => {
        prepared = true;
      },
    });
    await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    await bot.receive({ spoken: true, transcript: "baaki sab tabs" });
    assert.equal(prepared, true);
    assert.equal(actions.length, 0);
    await bot.receive({ spoken: true, transcript: " band kar do" });
    assert.equal(actions.length, 0);
    await bot.receive({
      calls: ["ctrl+f4", "ctrl+w", "alt+f4"].map((text) => ({
        id: text,
        name: "desktop",
        args: { steps: [{ action: "press", text }] },
      })),
    });
    assert.deepEqual(actions, [[{ action: "close_tab", text: "others" }]]);
    assert.deepEqual(errors, []);
    assert.equal(bot.turn, null);
  },
);
const desktopCall = (id, ...steps) => ({
  id,
  name: "desktop",
  args: { steps },
});
test(
  "Gemini uses the exact app in spoken requests even with unsupported tool arguments",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { bot, actions, errors } = setup(t);
    await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    for (const [transcript, name] of [
      ["Command Prompt khol do", "cmd"],
      ["पेंट खोलो", "paint"],
    ]) {
      await bot.receive({ spoken: true, transcript });
      assert.ok(bot.turn);
      await bot.receive({
        calls: [
          desktopCall(
            name,
            { action: "open", text: "bad.exe" },
            { action: "press", text: "F9" },
          ),
        ],
      });
      assert.equal(bot.turn, null);
    }
    assert.deepEqual(actions, [
      [{ action: "open", text: "cmd" }],
      [{ action: "open", text: "paint" }],
    ]);
    assert.deepEqual(errors, []);
  },
);
test(
  "a longer VS Code request observes the new window and prompts again only for unfinished work",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { bot, actions, answers, errors } = setup(t);
    const ws = await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    bot.screen.frame = async () => red;
    await bot.receive({ spoken: true, transcript: "VS Code kholo" });
    await bot.receive({
      spoken: true,
      transcript: " aur usme Test42.txt mein Hello likho",
    });
    assert.equal(actions.length, 0);
    await bot.receive({
      calls: [
        desktopCall(
          "launch",
          { action: "press", text: "win+r" },
          { action: "type", text: "premature" },
        ),
        desktopCall("extra", { action: "click", x: 45, y: 22 }),
      ],
    });
    assert.deepEqual(actions, [[{ action: "open", text: "vscode" }]]);
    assert.equal(bot.screen.previous, red);
    assert.match(JSON.stringify(ws.sent.at(-1)), /Test42\.txt/);
    await bot.receive({ done: true });
    await bot.receive({ delta: "VS Code is open.", done: true });
    assert.equal(answers.length, 0);
    assert.match(JSON.stringify(ws.sent.at(-1)), /Test42\.txt/);
    await bot.receive({
      calls: [desktopCall("write", { action: "type", text: "Hello" })],
    });
    await bot.receive({ done: true });
    await bot.receive({ delta: "Typed Hello", done: true });
    assert.deepEqual(answers, ["Typed Hello"]);
    assert.deepEqual(actions.at(-1), [{ action: "type", text: "Hello" }]);
    assert.equal(actions.length, 2);
    assert.deepEqual(errors, []);
  },
);
test(
  "a multi-step request can move the newly opened window, not the previous foreground",
  { skip: process.platform !== "win32" },
  async (t) => {
    let handle = 1;
    const { bot, actions, answers } = setup(t, "gemini", {
      activeTarget: () => handle,
    });
    await start(bot);
    await bot.ask("Open Notepad and move it left and show the File menu");
    handle = 2;
    await bot.receive({
      calls: [desktopCall("open", { action: "open", text: "notepad" })],
    });
    await bot.receive({
      calls: [desktopCall("snap", { action: "snap_left", text: "active" })],
    });
    assert.deepEqual(actions, [
      [{ action: "open", text: "notepad" }],
      [{ action: "snap_left", text: "active" }],
    ]);
    assert.deepEqual(answers, []);
  },
);
test("a focus change after launch blocks typing in an unrelated window", async (t) => {
  let window = 11;
  const { bot, actions, answers } = setup(t, "gemini", {
    activeTarget: () => window,
  });
  await start(bot);
  await bot.ask("Open Notepad and type hello");
  await bot.receive({
    calls: [desktopCall("open", { action: "open", text: "notepad" })],
  });
  window = 12;
  await bot.receive({
    calls: [desktopCall("type", { action: "type", text: "hello" })],
  });
  assert.equal(actions.length, 1);
  assert.match(answers[0], /Which window/);
});
test("unsupported app or shortcut asks for clarification without disconnecting or partially applying a batch", async (t) => {
  const { bot, actions, answers, errors } = setup(t);
  const ws = await start(bot);
  await bot.ask("Can you help me with the editor?");
  await bot.receive({
    calls: [
      desktopCall(
        "bad",
        { action: "click", x: 40, y: 20 },
        { action: "press", text: "f12" },
      ),
    ],
  });
  assert.match(JSON.stringify(ws.sent.at(-1)), /No input was sent/);
  await bot.receive({
    calls: [
      desktopCall("unknown", { action: "open", text: "C:\\untrusted.exe" }),
    ],
  });
  assert.match(answers[0], /Start menu/);
  assert.deepEqual(actions, []);
  assert.deepEqual(errors, []);
  assert.equal(ws.readyState, 1);
  await bot.ask("open notepad");
  await bot.receive({
    calls: [desktopCall("corrected", { action: "open", text: "notepad" })],
  });
  assert.equal(actions.length, 1);
});
test("a verbal promise without an app action prompts once and never claims success", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  await bot.ask("open notepad");
  await bot.receive({ delta: "Opening it now.", done: true });
  assert.match(JSON.stringify(ws.sent.at(-1)), /No app action was sent/);
  await bot.receive({ delta: "Done", done: true });
  assert.equal(answers.length, 1);
  assert.match(answers[0], /couldn't open/);
  assert.equal(actions.length, 0);
  assert.equal(bot.turn, null);
});
test("a specific question about a file reaches the user immediately", async (t) => {
  const { bot, actions, answers } = setup(t);
  await start(bot);
  await bot.ask("Open Notepad and edit my file");
  await bot.receive({
    calls: [desktopCall("file", { action: "open", text: "notepad" })],
  });
  await bot.receive({ done: true });
  await bot.receive({ delta: "Which file should I edit?", done: true });
  assert.deepEqual(answers, ["Which file should I edit?"]);
  assert.equal(actions.length, 1);
});
test(
  "exact spoken snap targets override an unsupported app, with interruptible spoken feedback",
  { skip: process.platform !== "win32" },
  async (t) => {
    const audio = [];
    const { bot, actions, errors } = setup(t, "gemini", {
      liveFeedback: () => true,
      activeTarget: () => 2,
      playAudio: (chunk) => audio.push(chunk),
    });
    const ws = await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    await bot.receive({
      spoken: true,
      transcript: "bhai is window ko utha karke ",
    });
    await bot.receive({ spoken: true, transcript: "left side mein laga do" });
    assert.equal(actions.length, 0);
    await bot.receive({
      calls: [desktopCall("a", { action: "snap_right", text: "bad.exe" })],
    });
    assert.deepEqual(actions, [[{ action: "snap_left", text: "active" }]]);
    assert.equal(bot.turn, null);
    assert.equal(
      ws.sent.at(-1).toolResponse.functionResponses[0].parts,
      undefined,
    );
    await bot.receive({
      audio: [Buffer.alloc(500)],
      calls: [desktopCall("late", { action: "close_window", text: "paint" })],
    });
    assert.equal(actions.length, 1);
    assert.equal(audio.length, 1);
    await bot.receive({ started: true });
    await bot.receive({ audio: [Buffer.alloc(500)] });
    assert.equal(audio.length, 1);
    assert.deepEqual(errors, []);
  },
);
test(
  "a promised snap without a tool call gets one retry, never a false success",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { bot, actions, answers } = setup(t, "gemini", {
      activeTarget: () => 7,
    });
    const ws = await start(bot);
    await bot.ask("Snap Paint left");
    await bot.receive({ done: true, delta: "Done" });
    assert.match(JSON.stringify(ws.sent.at(-1)), /No window action was sent/);
    await bot.receive({ done: true, delta: "Finished" });
    assert.equal(actions.length, 0);
    assert.match(answers[0], /window didn't change/);
  },
);
test(
  "open and snap uses the verified app, once, without awaiting a second model request",
  { skip: process.platform !== "win32" },
  async (t) => {
    const { bot, actions } = setup(t, "gemini", { activeTarget: () => 7 });
    await start(bot);
    await bot.ask("Paint kholo aur usko right side mein laga do");
    await bot.receive({
      calls: [
        desktopCall("a", { action: "press", text: "win+r" }),
        desktopCall("b", { action: "snap_right", text: "not listed" }),
      ],
    });
    assert.deepEqual(actions, [
      [{ action: "open", text: "paint" }],
      [{ action: "snap_right", text: "paint" }],
    ]);
    assert.equal(bot.turn, null);
  },
);
test(
  "a window switch or unknown app asks for clarification and keeps the connection alive",
  { skip: process.platform !== "win32" },
  async (t) => {
    let active = 1;
    const { bot, actions, answers, errors } = setup(t, "gemini", {
      activeTarget: () => active,
    });
    const ws = await start(bot);
    await bot.ask("Snap this window left");
    active = 2;
    await bot.receive({
      calls: [desktopCall("a", { action: "snap_left", text: "active" })],
    });
    await bot.ask("move the mystery app");
    await bot.receive({
      calls: [desktopCall("b", { action: "snap_left", text: "unknown.exe" })],
    });
    assert.deepEqual(actions, []);
    assert.equal(answers.length, 2);
    assert.ok(answers.every((x) => x.includes("?")));
    assert.deepEqual(errors, []);
    assert.equal(ws.readyState, 1);
  },
);
test("Gemini keeps a multi-step screenshot and Gmail task active across fresh observations", async (t) => {
  const { bot, actions, errors } = setup(t);
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({
    spoken: true,
    transcript: "Screenshot lo aur Gmail mein attach karke send karo",
  });
  const sequence = [
    { action: "save_screenshot", text: "desktop" },
    { action: "gmail_compose", text: "tester@example.org" },
    { action: "click", target: "Attach files", x: 300, y: 800 },
    { action: "attach_file" },
    { action: "wait" },
    { action: "click", target: "Send", effect: "send", x: 201, y: 800 },
  ];
  for (const [i, step] of sequence.entries()) {
    await bot.receive({
      calls: [{ id: String(i), name: "desktop", args: { steps: [step] } }],
    });
    await bot.receive({ done: true });
    assert.ok(bot.turn);
  }
  await bot.receive({ done: true });
  assert.deepEqual(
    actions,
    sequence.map((s) => [s]),
  );
  assert.equal(bot.turn, null);
  assert.deepEqual(errors, []);
});
test("Gemini waits for a new screen between an attachment and a parallel send request", async (t) => {
  const { bot, actions } = setup(t);
  const ws = await start(bot);
  await bot.ask("Attach this file and send");
  await bot.receive({
    calls: [
      {
        id: "attach",
        name: "desktop",
        args: { steps: [{ action: "attach_file" }] },
      },
      {
        id: "send",
        name: "desktop",
        args: { steps: [{ action: "click", target: "Send", effect: "send" }] },
      },
    ],
  });
  assert.deepEqual(actions, [[{ action: "attach_file" }]]);
  assert.match(
    ws.sent.at(-1).toolResponse.functionResponses[1].response.output,
    /Skipped/,
  );
});
test("Google setup blocks media until handshake and typed input starts no background capture", async (t) => {
  const { bot, answers } = setup(t);
  const asking = bot.ask("What color?");
  const ws = bot.ws;
  ws.open();
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.equal(ws.sent.length, 1);
  assert.equal(ws.headers, undefined);
  assert.equal(new URL(ws.url).hostname, "generativelanguage.googleapis.com");
  const config = ws.sent[0].setup;
  assert.equal(config.model, "models/gemini-4-live");
  assert.equal(
    config.tools[0].functionDeclarations[0].behavior,
    "NON_BLOCKING",
  );
  assert.match(config.systemInstruction.parts[0].text, /test preferences/);
  assert.deepEqual(config.contextWindowCompression, { slidingWindow: {} });
  ws.message({ setupComplete: {} });
  await asking;
  assert.deepEqual(ws.sent[1].clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "What color?" },
  ]);
  assert(!bot.screen.timer);
  ws.message({
    serverContent: {
      outputTranscription: { text: "Blue." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Blue."]);
});
test("Gemini pairs controls with the typed turn and final tool image", async (t) => {
  const frames = [blue, red],
    observed = [];
  const { bot, actions, errors } = setup(t, "gemini", {
    frame: async () => frames.shift(),
    observe: async (frame) => {
      observed.push(frame);
      return frame === blue ? "blue controls" : "red controls";
    },
  });
  const ws = await start(bot);
  await bot.ask("show me");
  assert.deepEqual(ws.sent.at(-1).clientContent.turns[0].parts, [
    { inlineData: { mimeType: "image/jpeg", data: "Ymx1ZQ==" } },
    { text: "blue controls\nshow me" },
  ]);
  const second = [{ ...label[0], x: 250, text: "Blue" }];
  ws.message({
    toolCall: {
      functionCalls: [call, { ...call, id: "two", args: { steps: second } }],
    },
  });
  await flush();
  assert.deepEqual(observed, [blue, red]);
  assert.deepEqual(actions, [label, second]);
  const results = ws.sent.at(-1).toolResponse.functionResponses;
  assert.deepEqual(
    results.map((r) => r.response.output),
    ["Executed", "Executed\nred controls"],
  );
  assert.equal(results.at(-1).parts[0].inlineData.data, "cmVk");
  assert.deepEqual(errors, []);
});

test("Gemini audio keeps its initial control lookup local and skips idle video", async (t) => {
  const observed = [];
  const { bot, actions } = setup(t, "gemini", {
    observe: async (frame, share = true) => {
      observed.push([frame, share]);
      return share ? "updated controls" : "private controls";
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  assert.deepEqual(observed, []);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(observed, [
    [blue, false],
    [blue, true],
  ]);
  assert.deepEqual(actions, [label]);
  assert(!JSON.stringify(ws.sent).includes("private controls"));
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].response.output,
    "Executed\nupdated controls",
  );
});

test("stale Gemini calls cannot act or finish a typed request during its control lookup", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, answers } = setup(t, provider, {
      observe: () => (++reads === 1 ? late.promise : ""),
    });
    const ws = await start(bot);
    const work = bot.ask("look");
    await flush();
    assert.equal(reads, 1);
    const count = ws.sent.length;
    await bot.receive({ calls: [call] });
    await bot.receive({ done: true });
    assert.deepEqual(actions, []);
    assert.deepEqual(answers, []);
    assert.equal(ws.sent.length, count);
    late.resolve("current controls");
    await work;
    const content = bot.direct
      ? ws.sent.at(-1).clientContent.turns[0].parts
      : ws.sent.at(-2).item.content;
    assert.equal(content.at(-1).text, "current controls\nlook");
  }
});

test("Gemini Stop discards pending lookups before sending prompts or tool results", async (t) => {
  for (const postAction of [false, true]) {
    const late = Promise.withResolvers();
    let reads = 0;
    const { bot, actions, errors } = setup(t, "gemini", {
      observe: () => (++reads === (postAction ? 2 : 1) ? late.promise : ""),
    });
    const ws = await start(bot);
    const pending = bot.ask("look");
    if (postAction) {
      await pending;
      ws.message({ toolCall: { functionCalls: [call] } });
    }
    await flush();
    assert.equal(reads, postAction ? 2 : 1);
    const sent = ws.sent.length;
    bot.close();
    late.resolve("late controls");
    await pending;
    await flush();
    assert.equal(ws.sent.length, sent);
    assert.deepEqual(actions, postAction ? [label] : []);
    assert.deepEqual(errors, []);
  }
});

test("live video suppresses duplicate frames and keeps streaming while a tool runs", async (t) => {
  let view = blue,
    release;
  const { bot, answers, errors } = setup(t, "gemini", {
    frame: async () => view,
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  const videos = () => ws.sent.filter((s) => s.realtimeInput?.video);
  assert.equal(videos().length, 1);
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ serverContent: { turnComplete: true } });
  bot.audio(Buffer.alloc(640));
  assert.equal(
    ws.sent.at(-1).realtimeInput.audio.mimeType,
    "audio/pcm;rate=16000",
  );
  assert.deepEqual(answers, []);
  view = red;
  // Force a sample while the tool is pending, respecting the one-second limit.
  const before = bot.screen.lastSent;
  await bot.screen.update();
  assert(performance.now() - before >= 900);
  assert.equal(videos().length, 2);
  assert.equal(videos()[1].realtimeInput.video.data, "cmVk");
  release("Applied");
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(videos().length, 2);
  assert.equal(ws.sent.at(-1).toolResponse.functionResponses[0].id, call.id);
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].parts[0].inlineData.data,
    "cmVk",
  );
  ws.message({
    serverContent: {
      outputTranscription: { text: "Applied." },
      turnComplete: true,
    },
  });
  assert.deepEqual(answers, ["Applied."]);
  assert.deepEqual(errors, []);
});
test("OpenRouter uses a bearer key, 24 kHz and one tool reply per completed call", async (t) => {
  const { bot, answers, actions, errors } = setup(t, "routerlive");
  const ws = await start(bot);
  assert.equal(new URL(ws.url).hostname, "openrouter.ai");
  assert(!ws.url.includes("sk-or-"));
  assert.equal(ws.headers.Authorization, "Bearer sk-or-test");
  assert.equal(ws.sent[0].session.audio.input.format.rate, 24000);
  bot.audio(Buffer.alloc(960));
  await flush();
  assert.equal(ws.sent[1].type, "input_audio_buffer.append");
  assert.equal(ws.sent[2].item.content[0].image_url, blue);
  const item = {
    type: "function_call",
    name: "desktop",
    status: "completed",
    call_id: "a",
    arguments: JSON.stringify({ steps: label }),
  };
  const response = {
    type: "response.done",
    response: { status: "completed", output: [item] },
  };
  ws.message(response);
  assert.deepEqual(actions, [], "a frame alone must never cause input");
  ws.message({ type: "input_audio_buffer.speech_stopped" });
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Label the screen",
  });
  ws.message({ type: "response.output_item.done", item });
  ws.message(response);
  ws.message(response);
  assert.deepEqual(actions, [label]);
  await flush();
  await bot.screen.reading;
  await flush();
  assert.equal(ws.sent.at(-2).item.call_id, "a");
  assert.equal(ws.sent.at(-1).type, "response.create");
  ws.message({
    type: "response.output_audio_transcript.delta",
    delta: "Done.",
  });
  ws.message({ type: "response.done", response: { status: "completed" } });
  assert.deepEqual(answers, ["Done."]);
  assert.deepEqual(errors, []);
});
test("an invalid later call prevents the entire group from running", async (t) => {
  const { bot, actions, errors } = setup(t);
  const ws = await start(bot);
  await bot.ask("test");
  ws.message({
    toolCall: {
      functionCalls: [
        call,
        { ...call, id: "two", args: { steps: [{ action: "unknown" }] } },
      ],
    },
  });
  await flush();
  assert.deepEqual(actions, []);
  assert.match(errors[0], /Unsupported action/);
  assert.equal(ws.readyState, 3);
});
test("Windows typing pauses spare the live deadline only during input", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const text = "x".repeat(5000);
  const steps = [{ action: "type", text }];
  for (const provider of ["gemini", "routerlive"]) {
    let typed = 0;
    const { bot, errors } = setup(t, provider, {
      act: ([step]) => {
        const { signal } = bot.turn.controller;
        return typeWindowsText(
          step.text,
          { active: () => 1n, type: () => typed++ },
          () => signal.throwIfAborted(),
          (ms) => {
            bot.typingPause(ms);
            t.mock.timers.tick(ms);
          },
          1n,
        );
      },
    });
    await start(bot);
    await bot.ask("write");
    await bot.receive({ calls: [{ ...call, args: { steps } }] });
    assert.equal(typed, text.length);
    t.mock.timers.tick(29999);
    assert.deepEqual(errors, []);
    t.mock.timers.tick(1);
    assert.match(errors[0], /timed out/);
  }
});

test("a stalled action gets only the typing pause already incurred", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const stalled = Promise.withResolvers();
  const { bot, errors } = setup(t, "gemini", {
    act: () => {
      bot.typingPause(15);
      return stalled.promise;
    },
  });
  await start(bot);
  await bot.ask("write");
  t.mock.timers.tick(29000);
  const steps = [{ action: "type", text: "x".repeat(5000) }];
  const pending = bot.receive({ calls: [{ ...call, args: { steps } }] });
  t.mock.timers.tick(1000);
  t.mock.timers.tick(14);
  assert.deepEqual(errors, []);
  t.mock.timers.tick(1);
  assert.match(errors[0], /timed out/);
  stalled.resolve();
  await pending;
});

test("tool cancellation aborts in-flight work and late tool feedback", async (t) => {
  let release;
  const { bot, cancelled, errors } = setup(t, "gemini", {
    act: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  ws.message({ toolCallCancellation: { ids: ["one"] } });
  release("Late");
  await flush();
  assert.equal(cancelled(), 1);
  assert(!ws.sent.some((e) => e.toolResponse));
  assert.deepEqual(errors, []);
});
test("Stop discards in-flight frames, pending setup and later socket events", async (t) => {
  let release;
  const { bot, actions } = setup(t, "gemini", {
    frame: () => new Promise((resolve) => (release = resolve)),
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  const sent = ws.sent.length;
  bot.close();
  release(blue);
  bot.audio(Buffer.alloc(640));
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.equal(ws.sent.length, sent);
  assert.deepEqual(actions, []);
  const other = setup(t).bot;
  const connecting = other.voiceReady();
  other.close();
  await connecting;
  assert(!other.ready);
});
test("ask after close is a no-op and schedules no turn timer", async (t) => {
  let armed = 0;
  const statuses = [];
  const { bot } = setup(t, "gemini", {
    arm: () => armed++,
    status: (text) => statuses.push(text),
  });
  bot.close();
  await bot.ask("hi");
  assert.equal(armed, 0);
  assert.deepEqual(statuses, []);
  assert.equal(bot.turn, null);
  assert.equal(bot.timer ?? null, null);
});
test("Google refreshes only an idle session and ignores old socket messages", async (t) => {
  const { bot, actions } = setup(t);
  const ws = await start(bot);
  ws.message({
    sessionResumptionUpdate: { resumable: true, newHandle: "resume-test" },
  });
  ws.message({ goAway: { timeLeft: "10s" } });
  const next = bot.ws;
  assert.notEqual(next, ws);
  next.open();
  assert.equal(next.sent[0].setup.sessionResumption.handle, "resume-test");
  next.message({ setupComplete: {} });
  await bot.ask("test");
  ws.message({ toolCall: { functionCalls: [call] } });
  assert.deepEqual(actions, []);
});
test("Gemini Live retries a reset before the socket opens, without replaying input", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  const first = bot.ws;
  bot.Socket = class extends Socket {
    constructor(...args) {
      super(...args);
      queueMicrotask(() => {
        this.open();
        this.message({ setupComplete: {} });
      });
    }
  };
  first.emit("error", Object.assign(Error(first.url), { code: "ECONNRESET" }));
  await ready;
  assert.deepEqual(first.sent, []);
  assert.equal(bot.ws.sent.length, 1);
  assert.ok(bot.ws.sent[0].setup);
});
for (const reason of ["ECONNRESET", "503"]) {
  test(`typed Gemini request keeps its original deadline after ${reason}`, async (t) => {
    t.mock.timers.enable({ apis: ["setTimeout"] });
    const { bot, errors } = setup(t);
    const asking = bot.ask("What color?");
    const first = bot.ws;
    const retry = Promise.withResolvers();
    bot.Socket = class extends Socket {
      constructor(...args) {
        super(...args);
        retry.resolve(this);
      }
    };
    t.mock.timers.tick(1000);
    if (reason === "503")
      first.emit("unexpected-response", null, { statusCode: 503, resume() {} });
    else first.emit("error", Object.assign(Error(), { code: reason }));

    t.mock.timers.tick(400);
    const second = await retry.promise;
    second.open();
    second.message({ setupComplete: {} });
    await asking;
    assert.deepEqual(first.sent, []);
    assert.equal(second.sent.length, 2);
    assert.ok(second.sent[0].setup);
    assert.deepEqual(second.sent[1].clientContent.turns[0].parts.at(-1), {
      text: "What color?",
    });

    t.mock.timers.tick(28599);
    assert.deepEqual(errors, []);
    t.mock.timers.tick(1);
    assert.deepEqual(errors, ["Gemini Live timed out. Start again to retry."]);
    assert.equal(bot.turn, null);
    assert.equal(second.readyState, 3);
  });
}
test("a 503 and a connection reset share one retry", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  let attempts = 0;
  bot.Socket = class extends Socket {
    constructor(...args) {
      super(...args);
      attempts++;
      queueMicrotask(() =>
        this.emit(
          "error",
          Object.assign(Error(this.url), { code: "ECONNRESET" }),
        ),
      );
    }
  };
  bot.ws.emit("unexpected-response", null, { statusCode: 503, resume() {} });
  await assert.rejects(ready, /connection was reset/);
  assert.equal(attempts, 1);
});
test("Stop cancels a pending handshake retry", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.emit(
    "error",
    Object.assign(Error(bot.ws.url), { code: "ECONNRESET" }),
  );
  bot.close();
  await ready;
  assert.equal(bot.ws, null);
});
test("a reset after opening does not retry and never echoes the key", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.open();
  bot.ws.emit(
    "error",
    Object.assign(Error(bot.ws.url), { code: "ECONNRESET" }),
  );
  await assert.rejects(ready, {
    message:
      "Gemini Live connection was reset. Check your network and try again.",
  });
});
test("a DNS failure does not suggest changing the API key", async (t) => {
  const { bot } = setup(t);
  const ready = bot.voiceReady();
  bot.ws.emit("error", Object.assign(Error(bot.ws.url), { code: "ENOTFOUND" }));
  await assert.rejects(ready, {
    message:
      "Could not resolve the Gemini Live server. Check your network and DNS.",
  });
});
test("Gemini Live reports handshake timeouts without exposing the URL", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    for (const code of [undefined, "ETIMEDOUT"]) {
      const { bot } = setup(t, provider);
      const pending = bot.voiceReady();
      const socket = bot.ws;
      const error = code
        ? Object.assign(Error(socket.url), { code })
        : Error("Opening handshake has timed out");
      socket.emit("error", error);
      await assert.rejects(pending, {
        message: "Gemini Live connection timed out.",
      });
      assert.equal(socket.readyState, 3);
      assert.deepEqual(socket.sent, []);
    }
  }
});
test("Gemini Live opening errors use fixed messages without keys or upstream text", async (t) => {
  const unreachable =
    "Could not reach Gemini Live. Check your network or proxy settings.";
  const certificate =
    "Could not verify the Gemini Live server certificate. Check your device clock or contact your network administrator.";
  const unknown = "Gemini Live connection failed. Try again.";
  for (const [provider, locale] of [
    ["gemini", "en"],
    ["routerlive", "ko"],
    ["gemini", "zh-Hans"],
    ["routerlive", "zh-Hant"],
  ]) {
    const tr = (text) => translate(locale, text);
    for (const [code, message] of [
      [
        "ECONNREFUSED",
        "The Gemini Live connection was refused. Check your network or proxy settings.",
      ],
      ["ENETDOWN", unreachable],
      ["ENETUNREACH", unreachable],
      ["EHOSTUNREACH", unreachable],
      ["CERT_HAS_EXPIRED", certificate],
      ["UNABLE_TO_GET_ISSUER_CERT_LOCALLY", certificate],
      ["SELF_SIGNED_CERT_IN_CHAIN", certificate],
      ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", certificate],
      ["ERR_TLS_CERT_ALTNAME_INVALID", certificate],
      ["CERT_UNKNOWN", unknown],
      [undefined, unknown],
    ]) {
      const { bot } = setup(t, provider, { tr });
      const pending = bot.voiceReady();
      const socket = bot.ws;
      const raw =
        "ECONNREFUSED " + socket.url + " " + socket.headers?.Authorization;
      socket.emit("error", Object.assign(Error(raw), { code }));
      await assert.rejects(pending, { message: tr(message) });
      if (locale !== "en") assert.notEqual(tr(message), message);
      assert.equal(socket.readyState, 3);
      assert.deepEqual(socket.sent, []);
    }
  }
});
test("Gemini Live ignores late opening errors after Stop", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    const { bot, errors } = setup(t, provider);
    const pending = bot.voiceReady();
    const socket = bot.ws;
    bot.close();
    socket.emit(
      "error",
      Object.assign(Error(socket.url), { code: "ECONNREFUSED" }),
    );
    await pending;
    assert.equal(bot.ws, null);
    assert.deepEqual(errors, []);
  }
});
test("an error on an established socket is not an opening failure", async (t) => {
  const { bot, errors } = setup(t);
  const socket = await start(bot);
  socket.emit("error", Object.assign(Error(socket.url), { code: "ENETDOWN" }));
  assert.deepEqual(errors, [
    "Gemini Live connection failed. Check your network and API key.",
  ]);
});
test("Gemini Live keeps key guidance for authentication failures", async (t) => {
  for (const provider of ["gemini", "routerlive"]) {
    for (const statusCode of [401, 403]) {
      const { bot } = setup(t, provider);
      const pending = bot.voiceReady();
      bot.ws.emit("unexpected-response", null, { statusCode, resume() {} });
      await assert.rejects(pending, /key/);
    }
  }
});
test("Google transcript fragments constrain the call like one transcript", async (t) => {
  const scroll = [
    { action: "scroll", dy: 600 },
    { action: "press", text: "space" },
  ];
  const click = [{ action: "click", x: 500, y: 500 }];
  for (const [fragments, steps, expected, error] of [
    [["Scroll", " up."], scroll, [[{ action: "scroll", dy: -600 }]]],
    [["Point at", " the Play", " button"], click, [], /marker/],
  ]) {
    const { bot, actions, errors } = setup(t, "gemini", {
      findLabel: async () => null,
    });
    const ws = await start(bot);
    bot.audio(Buffer.alloc(640));
    await flush();
    for (const text of fragments)
      ws.message({ serverContent: { inputTranscription: { text } } });
    ws.message({
      toolCall: {
        functionCalls: [{ id: "call", name: "desktop", args: { steps } }],
      },
    });
    await flush();
    await flush();
    assert.deepEqual(actions, expected, fragments.join(""));
    if (error)
      assert.match(
        JSON.stringify(ws.sent.at(-1)) + errors.join(" "),
        error,
        fragments.join(""),
      );
  }
});
test("Google pointing fragments read the frame's words once", async (t) => {
  let reads = 0;
  const word = (text, i, last) => ({
    text,
    confidence: 0.9,
    flags: last ? 3 : 1,
    rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
  });
  const { bot, actions } = setup(t, "gemini", {
    readWords: async (frame) => {
      assert.equal(frame, blue);
      reads++;
      return {
        words: [word("Play", 0, true)],
        width: 100,
        height: 200,
      };
    },
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  await bot.screen.update(true);
  for (const text of ["Point at", " the Play", " button"])
    ws.message({ serverContent: { inputTranscription: { text } } });
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  await flush();
  assert.equal(reads, 1);
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 150, y: 200 }],
  ]);
  // The words belong to the turn: Stop drops them and the next turn reads again.
  const ask = bot.ask("Point to the Play button.");
  await flush();
  bot.interrupt();
  await ask;
  const again = bot.ask("Point to the Play button.");
  await flush();
  if (bot.ws !== ws) {
    bot.ws.open();
    bot.ws.message({ setupComplete: {} });
  }
  await again;
  assert.equal(reads, 3);
  assert.equal(bot.ocr, undefined);
});
test("readLabel matches one target on a frame's words", async () => {
  const { readLabel } = require("../app/pointing");
  const words = [
    {
      text: "Play",
      confidence: 0.9,
      flags: 3,
      rect: { left: 0, right: 30, top: 30, bottom: 50 },
    },
  ];
  const read = async (frame, signal) => {
    assert.equal(frame, blue);
    assert.equal(signal, "signal");
    return { words, width: 100, height: 200 };
  };
  assert.deepEqual(await readLabel(blue, "the play button", "signal", read), {
    x: 150,
    y: 200,
  });
  assert.equal(await readLabel(blue, "pause", "signal", read), null);
  assert.equal(await readLabel(blue, "play", "signal", async () => null), null);
  assert.equal(await readLabel("", "play"), null);
});
test("OpenRouter uses its existing key and Google uses a separate key", () => {
  const storage = {
    isEncryptionAvailable: () => true,
    encryptString: (s) => Buffer.from(s),
    decryptString: (b) => b.toString(),
  };
  const prefs = {
    provider: "routerlive",
    model: defaults.routerlive,
    key: "sk-or-example",
    preferences: "",
  };
  const r = saveConfig({}, prefs, storage, {});
  const g = {
    ...prefs,
    provider: "gemini",
    model: defaults.gemini,
    key: "google-secret",
  };
  const both = saveConfig(r, g, storage, {});
  assert.equal(readKey("openrouter", both, storage, {}), prefs.key);
  assert.equal(readKey("routerlive", both, storage, {}), prefs.key);
  assert.equal(readKey("gemini", both, storage, {}), g.key);
  assert.equal(
    readKey("gemini", both, storage, { GEMINI_API_KEY: "direct" }),
    "direct",
  );
  assert(!JSON.stringify(credentials(both, {})).includes(g.key));
  assert.throws(
    () => saveConfig(r, { ...g, key: prefs.key }, storage, {}),
    /Google/,
  );
  assert.throws(
    () => saveConfig(r, { ...prefs, key: g.key }, storage, {}),
    /OpenRouter/,
  );
  assert.throws(
    () => saveConfig(r, { ...g, model: prefs.model }, storage, {}),
    /model/,
  );
});

test("Gemini streams an answer to the bar before waiting for the audio turn to end", async (t) => {
  const previews = [];
  const { bot, answers, status } = setup(t, "gemini", {
    preview: (s) => previews.push(s),
  });
  const ws = await start(bot);
  await bot.ask("How much flour?");
  ws.message({ serverContent: { outputTranscription: { text: "500" } } });
  ws.message({ serverContent: { outputTranscription: { text: " grams." } } });
  assert.deepEqual(previews, ["500"]);
  assert.equal(status.at(-1), "500 grams.");
  assert.deepEqual(answers, []);
  ws.message({ serverContent: { turnComplete: true } });
  assert.deepEqual(answers, ["500 grams."]);
  ws.message({ serverContent: { outputTranscription: { text: "late" } } });
  assert.deepEqual(previews, ["500"]);
});

test("a missed click gets a fresh Gemini frame before the same label can be tried again", async (t) => {
  const { missedClick } = require("../app/controls/guard");
  let attempts = 0;
  const { bot } = setup(t, "gemini", {
    frame: async () => (attempts ? red : blue),
    act: async () => (++attempts === 1 ? missedClick : "Executed"),
  });
  const ws = await start(bot);
  await bot.ask("Click Connect");
  const click = (id) => ({
    id,
    name: "desktop",
    args: { steps: [{ action: "click", target: "Connect" }] },
  });
  await bot.receive({ calls: [click("first")] });
  const response = ws.sent.at(-1).toolResponse.functionResponses[0];
  assert.equal(response.parts[0].inlineData.data, "cmVk");
  await bot.receive({ calls: [click("second")] });
  await bot.receive({ calls: [click("third")] });
  assert.equal(attempts, 2);
});
test("Gemini skips parallel actions after a missed click until it has checked the new screen", async (t) => {
  const { missedClick } = require("../app/controls/guard");
  let attempts = 0;
  const { bot } = setup(t, "gemini", {
    act: async () => {
      attempts++;
      return missedClick;
    },
  });
  const ws = await start(bot);
  await bot.ask("Click Connect and type");
  await bot.receive({
    calls: [
      {
        id: "first",
        name: "desktop",
        args: { steps: [{ action: "click", target: "Connect" }] },
      },
      {
        id: "next",
        name: "desktop",
        args: { steps: [{ action: "type", text: "hello" }] },
      },
    ],
  });
  assert.equal(attempts, 1);
  assert.match(
    ws.sent.at(-1).toolResponse.functionResponses[1].response.output,
    /Skipped/,
  );
});
test("a fresh tool ID cannot repeat a desktop input within a turn, but the next request can", async (t) => {
  const { bot, actions, answers } = setup(t);
  const ws = await start(bot);
  await bot.ask("Show the next paragraph");
  const scroll = async (id, step) => {
    ws.message({
      toolCall: {
        functionCalls: [{ id, name: "desktop", args: { steps: [step] } }],
      },
    });
    await flush();
    ws.message({ serverContent: { turnComplete: true } });
  };
  const step = { action: "scroll", dy: 600 };
  await scroll("a", step);
  await scroll("b", { dy: 600, action: "scroll" });
  assert.equal(actions.length, 1);
  assert.match(
    ws.sent.at(-1).toolResponse.functionResponses[0].response.output,
    /duplicate was skipped/,
  );
  await scroll("c", step);
  assert.equal(actions.length, 1);
  assert.match(answers.at(-1), /Paused/);
  await bot.ask("Scroll down again");
  await scroll("d", step);
  assert.equal(actions.length, 2);
});

test("a final scroll transcript corrects direction, then closes the turn without a second input", async (t) => {
  let chimes = 0;
  const { bot, actions, answers } = setup(t, "gemini", {
    acknowledge: () => chimes++,
  });
  const ws = await start(bot);
  bot.audio(Buffer.alloc(640));
  await flush();
  ws.message({ serverContent: { inputTranscription: { text: "Scroll up." } } });
  ws.message({ voiceActivity: { type: "ACTIVITY_END" } });
  assert.equal(actions.length, 0);
  const scroll = {
    name: "desktop",
    id: "scroll",
    args: {
      steps: [
        { action: "scroll", dy: 600 },
        { action: "press", text: "space" },
      ],
    },
  };
  ws.message({ toolCall: { functionCalls: [scroll] } });
  await flush();
  assert.deepEqual(actions, [[{ action: "scroll", dy: -600 }]]);
  assert.equal(chimes, 1);
  assert.deepEqual(answers, ["Done"]);
  assert.equal(
    ws.sent.at(-1).toolResponse.functionResponses[0].scheduling,
    "SILENT",
  );
  ws.message({ toolCall: { functionCalls: [{ ...scroll, id: "later" }] } });
  assert.equal(actions.length, 1);
});

test("a failed quick action never gives the success chime or a Done response", async (t) => {
  const { bot, answers } = setup(t, "gemini", {
    act: async () =>
      "The scroll step did not work: No target. Look at the new screenshot and fix it.",
    acknowledge: () => assert.fail("success chime on failure"),
  });
  await start(bot);
  bot.audio(Buffer.alloc(640));
  await bot.receive({ spoken: true, transcript: "Scroll down." });
  await bot.receive({
    calls: [{ ...call, args: { steps: [{ action: "scroll", dy: 600 }] } }],
  });
  assert.deepEqual(answers, ["The scroll step did not work: No target."]);
});
test("exact OpenRouter voice actions return a result without another response request", async (t) => {
  const { bot, actions } = setup(t, "routerlive");
  const ws = await start(bot);
  bot.audio(Buffer.alloc(960));
  await flush();
  ws.message({
    type: "conversation.item.input_audio_transcription.completed",
    transcript: "Press space.",
  });
  ws.message({
    type: "response.done",
    response: {
      status: "completed",
      output: [
        {
          type: "function_call",
          name: "desktop",
          status: "completed",
          call_id: "abc",
          arguments: JSON.stringify({
            steps: [{ action: "press", text: "enter" }],
          }),
        },
      ],
    },
  });
  await flush();
  assert.deepEqual(actions, [[{ action: "press", text: "space" }]]);
  assert.equal(ws.sent.at(-1).item.type, "function_call_output");
  assert(!ws.sent.some((e) => e.type === "response.create"));
});

test("the label reader can relocate a mark but cannot authorize a click", async (t) => {
  const { bot, actions, errors } = setup(t, "gemini", {
    findLabel: async (frame, target) => {
      assert.equal(frame, blue);
      assert.equal(target, "Play button");
      return { x: 400, y: 700 };
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  await flush();
  assert.deepEqual(actions, [
    [{ action: "label", text: "Play button", x: 400, y: 700 }],
  ]);
  await bot.ask("Point to the Play button.");
  ws.message({
    toolCall: {
      functionCalls: [
        {
          ...call,
          id: "two",
          args: { steps: [{ action: "click", x: 500, y: 500 }] },
        },
      ],
    },
  });
  await flush();
  assert.equal(actions.length, 1);
  assert.match(errors[0], /pointing request/);
});

test("Stop while checking a label prevents a late mark", async (t) => {
  let release, signal;
  const { bot, actions } = setup(t, "gemini", {
    findLabel: (image, text, abort) => {
      signal = abort;
      return new Promise((resolve) => {
        release = resolve;
      });
    },
  });
  const ws = await start(bot);
  await bot.ask("Point to the Play button.");
  ws.message({ toolCall: { functionCalls: [call] } });
  bot.close();
  assert(signal.aborted);
  release({ x: 345, y: 123 });
  await flush();
  assert.equal(actions.length, 0);
});

test("only unique, confident, whole lines can refine a label", () => {
  const { matchLabel } = require("../app/pointing");
  const word = {
    text: "Pause",
    confidence: 0.91,
    flags: 3,
    rect: { left: 5, right: 25, top: 30, bottom: 50 },
  };
  const find = (words) => matchLabel(words, "the pause button", 100, 200);
  assert.deepEqual(find([word]), { x: 150, y: 200 });
  assert.equal(find([word, word]), null);
  assert.equal(find([{ ...word, confidence: 0.3 }]), null);
  assert.equal(find([{ ...word, flags: 1, text: "Press" }, word]), null);
  assert.equal(find([{ ...word, text: "Paused" }]), null);
  const line = (...texts) =>
    texts.map((text, i) => ({
      ...word,
      text,
      flags: i === texts.length - 1 ? 3 : 1,
      rect: { left: 40 * i, right: 40 * i + 30, top: 30, bottom: 50 },
    }));
  const copy = line("Copy");
  const copyLink = line("Copy", "link");
  const link = (words) => matchLabel(words, "the copy link", 100, 200);
  assert.deepEqual(link(copyLink), { x: 350, y: 200 });
  assert.deepEqual(link(copy), { x: 150, y: 200 });
  assert.equal(link([...copy, ...copyLink]), null);
});

test("a wait or a new ID cannot replay the same Gemini input", async (t) => {
  const { bot, actions } = setup(t);
  await start(bot);
  await bot.ask("Fill the form");
  const input = { action: "type", text: "Sample" };
  await bot.receive({
    calls: [desktopCall("one", input), desktopCall("two", input)],
  });
  await bot.receive({
    calls: [desktopCall("wait", { action: "wait", ms: 150 })],
  });
  await bot.receive({ calls: [desktopCall("three", input)] });
  assert.equal(actions.flat().filter((s) => s.action === "type").length, 1);
});
test("mixed replay and new tool IDs stop without repeating input or dropping voice", async (t) => {
  const { bot, actions, errors, answers } = setup(t);
  await start(bot);
  await bot.ask("Fill the form");
  const first = desktopCall("one", { action: "type", text: "Sample" });
  await bot.receive({ calls: [first] });
  await bot.receive({
    calls: [first, desktopCall("two", { action: "press", text: "enter" })],
  });
  assert.equal(actions.length, 1);
  assert.equal(errors.length, 0);
  assert.match(answers.at(-1), /already ran/);
});
test("a failed or uncertain click stops dependent parallel calls", async (t) => {
  for (const output of [
    "The click step did not work: lost target.",
    "No visible change near the click.",
  ]) {
    let called = 0;
    const { bot } = setup(t, "gemini", {
      act: async () => {
        called++;
        return output;
      },
    });
    await start(bot);
    await bot.ask("Fill the form");
    await bot.receive({
      calls: [
        desktopCall("one", { action: "click", x: 100, y: 200 }),
        desktopCall("two", { action: "type", text: "Sample" }),
      ],
    });
    assert.equal(called, 1);
  }
});
test("Gemini respects a negated launch and uses the final explicitly corrected app", async (t) => {
  for (const text of [
    "Do not open 4 browsers",
    "Chrome mat kholo",
    "Chrome kholo, nahi, calculator kholo",
  ]) {
    const { bot, actions } = setup(t);
    await start(bot);
    await bot.ask(text);
    await bot.receive({
      calls: [desktopCall("launch", { action: "open", text: "chrome" })],
    });
    if (text.includes("calculator"))
      assert.equal(actions[0][0].text, "calculator");
    else assert.deepEqual(actions, []);
  }
});

test("live voice dispatches the final local layout once and ignores suggested clicks", async (t) => {
  const local = [];
  const { bot, answers, actions, errors } = setup(t, "gemini", {
    desktopRequest: (text) =>
      require("../app/desktop-voice").desktopRequest(text, "win32"),
    performDesktop: async (task) => {
      local.push(task);
      return "2 windows arranged";
    },
  });
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ spoken: true, transcript: "Open Chrome" });
  await bot.receive({ transcript: " and Notepad side by side" });
  assert.deepEqual(local, []);
  const calls = [
    call,
    { ...call, id: "two", args: { steps: [{ action: "click", x: 1, y: 1 }] } },
  ];
  await bot.receive({ calls });
  await bot.receive({ calls });
  assert.equal(local.length, 1);
  assert.deepEqual(local[0].apps, ["chrome", "notepad"]);
  assert.deepEqual(actions, []);
  assert.deepEqual(answers, ["2 windows arranged"]);
  assert.deepEqual(errors, []);
});
test("live layout corrections and negation supersede partial speech", async (t) => {
  const { bot, actions, answers } = setup(t, "gemini", {
    desktopRequest: (text) =>
      require("../app/desktop-voice").desktopRequest(text, "win32"),
    performDesktop: () => assert.fail("Cancelled layout"),
  });
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({
    spoken: true,
    transcript: "Chrome aur Paint side by side",
  });
  await bot.receive({ transcript: " mat lagao" });
  await bot.receive({ calls: [call] });
  assert.deepEqual(answers, ["No action taken."]);
  assert.deepEqual(actions, []);
});

function localVoice(t, run) {
  const audio = [],
    results = [];
  const x = setup(t, "gemini", {
    desktopRequest: (text) =>
      require("../app/desktop-voice").desktopRequest(text, "win32"),
    performDesktop: run,
    playAudio: (chunk) => audio.push(chunk),
    done: (text, kind) => results.push({ text, kind }),
  });
  return { ...x, audio, results };
}
test("a verbal promise alone runs the complete user command once, with no early success audio or late click", async (t) => {
  const tasks = [];
  const { bot, results, audio, actions } = localVoice(t, async (task) => {
    tasks.push(task.kind);
    return task.kind === "new_tab" ? "New tab opened" : "Minimized 3 windows";
  });
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  for (const [first, second] of [
    ["naya tab", " khol do"],
    ["saari windows", " minimize kar do"],
  ]) {
    await bot.receive({ spoken: true, transcript: first });
    await bot.receive({ transcript: second });
    await bot.receive({ delta: "Done", audio: [Buffer.alloc(1600)] });
    assert.equal(tasks.length, results.length);
    await bot.receive({ done: true });
    await bot.receive({ calls: [call] });
    await bot.receive({ done: true });
  }
  assert.deepEqual(tasks, ["new_tab", "minimize_all"]);
  assert.deepEqual(actions, []);
  assert.deepEqual(audio, []);
  assert.deepEqual(results, [
    { text: "New tab opened", kind: "done" },
    { text: "Minimized 3 windows", kind: "done" },
  ]);
});
test("a second turn-complete event during a local action cannot duplicate it", async (t) => {
  const gate = Promise.withResolvers();
  let count = 0;
  const { bot, results } = localVoice(t, async () => {
    count++;
    return gate.promise;
  });
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ spoken: true, transcript: "minimize all" });
  const pending = bot.receive({ done: true });
  await bot.receive({ done: true });
  await bot.receive({ calls: [call] });
  assert.equal(count, 1);
  assert.deepEqual(results, []);
  gate.reject(Error("Minimized 1 of 3 windows."));
  await pending;
  assert.deepEqual(results, [
    { text: "Minimized 1 of 3 windows.", kind: "note" },
  ]);
});
test("late cancellation of a partial tab request cannot execute", async (t) => {
  const { bot, results } = localVoice(t, () =>
    assert.fail("Unexpected local action"),
  );
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ spoken: true, transcript: "Naya tab" });
  await bot.receive({ transcript: " mat kholo" });
  await bot.receive({ done: true, delta: "Done" });
  assert.deepEqual(results, [{ text: "No action taken.", kind: "note" }]);
});
test("a wait or a missing tool is not completion of an unknown command", async (t) => {
  const { bot, answers } = setup(t);
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ spoken: true, transcript: "click on the blue icon" });
  await bot.receive({ delta: "It is done.", done: true });
  assert.match(answers[0], /No desktop action/);
  await bot.receive({ spoken: true, transcript: "click on the blue icon" });
  await bot.receive({ calls: [desktopCall("waiting", { action: "wait" })] });
  await bot.receive({ done: true });
  await bot.receive({ delta: "I clicked it.", done: true });
  assert.match(answers[1], /No desktop action/);
});

test("Live waits for speech end when a later fragment can negate an early command", async (t) => {
  const { bot, actions, answers } = setup(t);
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ started: true });
  await bot.receive({ spoken: true, transcript: "open Chrome" });
  await bot.receive({
    calls: [desktopCall("premature", { action: "open", text: "chrome" })],
  });
  assert.deepEqual(actions, []);
  await bot.receive({ spoken: true, transcript: " mat kholo" });
  await bot.receive({ spoken: true, ended: true });
  assert.deepEqual(actions, []);
  assert.deepEqual(answers, ["No action taken."]);
});
test("one finished local request consumes duplicate pending packets once", async (t) => {
  let count = 0;
  const { bot, actions } = setup(t, "gemini", {
    desktopRequest: (text) =>
      text === "new tab" ? { kind: "new_tab" } : undefined,
    performDesktop: async () => {
      count++;
      return "New tab opened";
    },
  });
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ started: true });
  await bot.receive({ spoken: true, transcript: "new tab" });
  const calls = [desktopCall("deferred", { action: "click", target: "Save" })];
  await bot.receive({ calls });
  assert.equal(count, 0);
  await bot.receive({ spoken: true, ended: true, calls });
  await bot.receive({ calls });
  assert.equal(count, 1);
  assert.deepEqual(actions, []);
});

test("a completed Live turn recovers a missing activity end without repeating a wheel action", async (t) => {
  const { bot, actions } = setup(t);
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ started: true });
  await bot.receive({ spoken: true, transcript: "Scroll down karo." });
  const calls = [desktopCall("wheel", { action: "scroll", dy: -600 })];
  await bot.receive({ calls });
  assert.deepEqual(actions, []);
  await bot.receive({ done: true });
  await bot.receive({ calls });
  assert.deepEqual(actions, [[{ action: "scroll", dy: 600 }]]);
});
test("a spoken-only scroll uses the final direction and survives a late end marker", async (t) => {
  const { bot, actions } = setup(t);
  await start(bot);
  bot.streaming = true;
  bot.screen.previous = blue;
  await bot.receive({ started: true });
  await bot.receive({ spoken: true, transcript: "ऊपर स्क्रॉल कर दो।" });
  const finished = bot.receive({ delta: "Done", done: true });
  await bot.receive({ ended: true, spoken: true });
  await finished;
  assert.deepEqual(actions, [[{ action: "scroll", dy: -600 }]]);
});
test("a new voice or a late cancellation during the missing marker grace period revokes input", async (t) => {
  for (const event of [
    { started: true },
    { spoken: true, transcript: " mat karo" },
    { cancelled: ["early"] },
  ]) {
    const { bot, actions } = setup(t);
    await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    await bot.receive({ started: true });
    await bot.receive({ spoken: true, transcript: "scroll down" });
    await bot.receive({
      calls: [desktopCall("early", { action: "scroll", dy: 600 })],
    });
    const done = bot.receive({ done: true });
    await bot.receive(event);
    await done;
    assert.deepEqual(actions, []);
  }
});

test("a phonetic launch hint requires an independent matching open and consumes a single step", async (t) => {
  for (const first of [
    null,
    { action: "open", text: "chrome" },
    { action: "open", text: "calculator" },
    { action: "click", x: 100, y: 100 },
  ]) {
    const { bot, actions } = setup(t);
    await start(bot);
    bot.streaming = true;
    bot.screen.previous = blue;
    await bot.receive({ spoken: true, transcript: "Chrome Cola" });
    if (first)
      await bot.receive({
        calls: [
          desktopCall("first", first),
          desktopCall("side", { action: "focus", text: "chrome" }),
        ],
      });
    await bot.receive({ done: true });
    await bot.receive({
      calls: [desktopCall("again", { action: "open", text: "chrome" })],
    });
    assert.deepEqual(actions, first?.text === "chrome" ? [[first]] : []);
  }
});
