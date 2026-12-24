const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { Subscription } = require("../app/codex");
const { Speech } = require("../app/speech");
const { endpoint } = require("../app/local-services");
const { setImmediate: tick } = require("node:timers/promises");
class Mock {
  messages = [];
  account() {
    return true;
  }
  async request(method, p) {
    this.messages.push({ method, p });
    if (method === "model/list")
      return { data: [{ model: "mock", inputModalities: ["audio", "image"] }] };
    if (method === "thread/start") return { thread: { id: "test" } };
    if (method === "turn/start") return { turn: { id: "turn" } };
  }
  send(msg) {
    this.messages.push(msg);
  }
  close() {}
}
function client(Transport = Mock, overrides = {}) {
  const events = [];
  const bot = new Subscription(
    null,
    {
      arm() {},
      cancel() {},
      status() {},
      preferences: "",
      frame: async () => {
        events.push("frame");
        return "sample";
      },
      act: async (steps) => {
        events.push(steps);
      },
      done: (s) => events.push(s),
      error: (e) => events.push(e),
      ...overrides,
    },
    Transport,
  );
  return { bot, events };
}
const tool = {
  id: 1,
  method: "item/tool/call",
  params: {
    threadId: "test",
    turnId: "turn",
    tool: "desktop",
    arguments: { steps: [{ action: "label", x: 123, y: 456, text: "Hi" }] },
  },
};
const screenshot = (name) =>
  "data:image/jpeg;base64," +
  readFileSync(join(__dirname, "fixtures", name + ".jpg"), "base64");

test("no account means no screen capture or API fallback", async () => {
  const { bot, events } = client(
    class extends Mock {
      account() {
        return false;
      }
    },
  );
  await assert.rejects(bot.ask("hello"), /Sign in/);
  assert(!events.includes("frame"));
  assert(bot.closed);
});
test("one ephemeral ChatGPT thread handles screen, tools, feedback and audio", async () => {
  const { bot, events } = client();
  await bot.ask("hello");
  const msgs = bot.server.messages;
  assert.equal(msgs[1].p.ephemeral, true);
  assert.equal(msgs[1].p.approvalPolicy, "never");
  assert.deepEqual(msgs[2].p.input[0], { type: "image", url: "sample" });
  await bot.receive(tool);
  assert.deepEqual(events, ["frame", tool.params.arguments.steps, "frame"]);
  assert.equal(msgs.at(-1).result.contentItems[1].imageUrl, "sample");
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  await bot.ask(null, "audio");
  assert.equal(msgs.at(-1).p.input[1].type, "audio");
  assert.equal(msgs.filter((m) => m.method === "thread/start").length, 1);
});
test("ChatGPT pairs each hint with its own image and preserves the tool result", async () => {
  const frames = ["before", "after"];
  const { bot } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async (frame) => "controls for " + frame,
    act: async () => "Marked",
  });
  await bot.ask("show me");
  assert.deepEqual(bot.server.messages.at(-1).p.input, [
    { type: "image", url: "before" },
    { type: "text", text: "controls for before", text_elements: [] },
    { type: "text", text: "show me", text_elements: [] },
  ]);
  await bot.receive(tool);
  assert.deepEqual(bot.server.messages.at(-1).result.contentItems, [
    { type: "inputText", text: "Marked\ncontrols for after" },
    { type: "inputImage", imageUrl: "after" },
  ]);
  await assert.rejects(bot.receive(tool), /Duplicate/);
});

test("ChatGPT omits consecutive identical images after labels within one turn", async () => {
  const blue = screenshot("blue");
  const red = screenshot("red");
  const frames = [blue, blue, red, red, blue, blue];
  const observed = [];
  const { bot } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async (url) => "hint " + observed.push(url),
    act: async () => "Marked",
  });
  await bot.ask("mark the circle");
  assert.equal(bot.server.messages.at(-1).p.input[0].url, blue);
  for (const [id, image] of [
    [1, null],
    [2, red],
    [3, null],
    [4, blue],
  ]) {
    await bot.receive({ ...tool, id });
    const { success, contentItems } = bot.server.messages.at(-1).result;
    assert.equal(success, true);
    assert.match(contentItems[0].text, /^Marked\n/);
    assert.ok(contentItems[0].text.endsWith("hint " + (id + 1)));
    if (image) {
      assert.deepEqual(contentItems[1], {
        type: "inputImage",
        imageUrl: image,
      });
      assert.doesNotMatch(contentItems[0].text, /unchanged/);
    } else {
      assert.equal(contentItems.length, 1);
      assert.match(contentItems[0].text, /Fresh screenshot is unchanged/);
    }
  }
  await bot.receive({
    method: "turn/completed",
    params: { threadId: "test", turn: { id: "turn", status: "completed" } },
  });
  await bot.ask("check again");
  assert.equal(bot.server.messages.at(-1).p.input[0].url, blue);
  assert.deepEqual(observed, [blue, blue, red, red, blue, blue]);
  bot.close();
});

function desktopCall(id, ...steps) {
  return { ...tool, id, params: { ...tool.params, arguments: { steps } } };
}

test("ChatGPT shows a changed screen again on the first unchanged wait only", async () => {
  const blue = screenshot("blue");
  const red = screenshot("red");
  const wait = { action: "wait" };
  const click = { action: "click", x: 800, y: 200 };
  const frames = [blue, blue, red, red, red, blue, blue, blue];
  const { bot, events } = client(Mock, {
    frame: async () => frames.shift(),
    observe: async () => "frames left " + frames.length,
  });
  await bot.ask("open the next view and wait");
  for (const [id, steps, image] of [
    [1, [wait], null],
    [2, [click], red],
    [3, [wait, wait], red],
    [4, [wait], null],
    [5, [wait], blue],
    [6, [wait, ...tool.params.arguments.steps], null],
    [7, [wait], null],
  ]) {
    await bot.receive(desktopCall(id, ...steps));
    const items = bot.server.messages.at(-1).result.contentItems;
    assert.deepEqual(
      items.slice(1),
      image ? [{ type: "inputImage", imageUrl: image }] : [],
    );
    assert.ok(items[0].text.endsWith("frames left " + (7 - id)));
    if (id === 3) assert.doesNotMatch(items[0].text, /Refer to the last image/);
  }
  assert.deepEqual(
    events.flat().filter((s) => s.action === "click"),
    [click],
  );
  assert.equal(frames.length, 0);
  bot.close();
});

test("ChatGPT drops a pending wait image on Stop and starts the next turn fresh", async () => {
  const late = Promise.withResolvers();
  const red = screenshot("red");
  const frames = [screenshot("blue"), red, late.promise, red, red];
  const { bot } = client(Mock, { frame: async () => frames.shift() });
  const wait = { action: "wait" };
  await bot.ask("open the next view");
  await bot.receive(desktopCall(1, { action: "click", x: 800, y: 200 }));
  const pending = bot.receive(desktopCall(2, wait));
  await tick();
  bot.interrupt();
  const count = bot.server.messages.length;
  late.resolve(red);
  await pending;
  assert.equal(bot.server.messages.length, count);
  await bot.ask("watch this view");
  await bot.receive(desktopCall(3, wait));
  assert.equal(bot.server.messages.at(-1).result.contentItems.length, 1);
  bot.close();
});

test("ChatGPT never deduplicates remote URLs or malformed data URLs", async () => {
  for (const url of [
    "https://example.invalid/frame.jpg",
    "data:image/jpeg;base64,",
    "data:image/jpeg;base64,AA=",
    "data:image/png;base64,!!!!",
  ]) {
    const { bot } = client(Mock, { frame: async () => url });
    await bot.ask("mark it");
    await bot.receive(tool);
    assert.equal(
      bot.server.messages.at(-1).result.contentItems[1].imageUrl,
      url,
    );
    bot.close();
  }
});

test("ChatGPT drops interrupted control lookups and blocks overlapping tool calls", async () => {
  for (const postAction of [false, true]) {
    const late = Promise.withResolvers();
    let observations = 0;
    const { bot, events } = client(Mock, {
      frame: async () => screenshot("blue"),
      observe: () =>
        ++observations === (postAction ? 2 : 1) ? late.promise : "",
    });
    if (postAction) await bot.ask("show me");
    const work = postAction ? bot.receive(tool) : bot.ask("show me");
    await tick();
    assert.equal(observations, postAction ? 2 : 1);
    if (postAction) {
      await assert.rejects(bot.receive({ ...tool, id: 2 }), /overlapping/);
      assert.deepEqual(events.filter(Array.isArray), [
        tool.params.arguments.steps,
      ]);
    }
    bot.interrupt();
    const sent = bot.server.messages.length;
    late.resolve("late hint");
    await work;
    assert.equal(bot.server.messages.length, sent);
    await bot.ask("try again");
    assert.equal(bot.server.messages.at(-1).p.input[0].url, screenshot("blue"));
    bot.close();
  }
});

test("no desktop action after interruption", async () => {
  const { bot, events } = client();
  await bot.ask("hello");
  bot.interrupt();
  await bot.receive(tool);
  assert.equal(bot.server.messages.at(-1).result.success, false);
  assert.deepEqual(events, ["frame"]);
});
class VisionOnly extends Mock {
  async request(method, p) {
    const result = await super.request(method, p);
    if (method === "model/list") result.data[0].inputModalities = ["image"];
    return result;
  }
}
function withWhisper(recognize, Transport = VisionOnly) {
  const signals = [];
  const { bot, events } = client(Transport, {
    localVoice: true,
    language: "en",
    request: async (url, params) => {
      assert.equal(params.redirect, "error");
      if (url === endpoint("whisper") + "/health")
        return Response.json({ status: "ok" });
      assert.equal(url, endpoint("whisper") + "/inference");
      signals.push(params.signal);
      assert.equal(params.body.get("language"), "en");
      return Response.json({ text: await recognize(signals.length) });
    },
  });
  const push = (n, loud = false) => {
    for (let i = 0; i < n; i++) bot.audio(Buffer.alloc(640, loud ? 20 : 0));
  };
  return { bot, events, signals, push };
}
test("ChatGPT explains unrecognized local speech without sending a turn", async () => {
  const { bot, events, push } = withWhisper(() => "[BLANK_AUDIO]");
  const { translate } = require("../app/i18n");
  bot.tr = (text) => translate("zh-Hans", text);
  await bot.voiceReady();
  push(10, true);
  push(13);
  await tick();
  assert.deepEqual(events, ["Whisper 未能识别指令。请再说一次或输入指令。"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("ChatGPT reports a local Whisper deadline without starting another request", async () => {
  const { bot, events, signals, push } = withWhisper(() => {
    throw new DOMException("deadline", "TimeoutError");
  });
  await bot.voiceReady();
  bot.tr = (_, { seconds }) => "Whisper: " + seconds;
  push(10, true);
  push(13);
  await tick();
  assert.equal(signals.length, 1);
  assert.deepEqual(events, ["Whisper: 30"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("a locally transcribed workflow bypasses the model turn", async () => {
  const { bot, events } = withWhisper(() => "List workflows.");
  bot.workflow = async (text) => {
    assert.equal(text, "List workflows");
    return "No saved workflows";
  };
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["No saved workflows"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("ChatGPT can mark a locally transcribed target without a frame or model turn", async () => {
  const { bot, events } = withWhisper(() => "Point to the Play button.");
  bot.point = async (text) => text === "Point to the Play button";
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["Marked"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});

test("a vision-only ChatGPT connection can navigate by voice without a screenshot or model turn", async () => {
  const lines = [
    "Scroll down.",
    "A little more.",
    "New tab.",
    "Press the left arrow key.",
    "Press right arrow.",
    "Press the up arrow.",
    "Press down arrow key.",
  ];
  const { bot, events, signals, push } = withWhisper((n) => lines[n - 1]);
  await bot.voiceReady();
  assert.equal(bot.hasAudio, false);
  assert.equal(bot.rate, 16000);
  for (let i = 1; i <= lines.length; i++) {
    push(10, true);
    push(12);
    await tick();
    assert.equal(signals.length, i);
    assert.equal(events.length, 2 * (i - 1));
    push(1);
    await tick();
  }
  assert.deepEqual(events.filter(Array.isArray), [
    [{ action: "scroll", dy: 600 }],
    [{ action: "scroll", dy: 200 }],
    [{ action: "press", text: "primary+t" }],
    [{ action: "press", text: "left" }],
    [{ action: "press", text: "right" }],
    [{ action: "press", text: "up" }],
    [{ action: "press", text: "down" }],
  ]);
  assert(!events.includes("frame"));
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});
test("other Whisper commands go to ChatGPT as text with a fresh frame, even on audio-capable models", async () => {
  for (const text of [
    "Click",
    "Type hello",
    "Press enter",
    "Press shift+up",
    "Press the left arrow twice",
    "Scroll down and stop at the map",
  ]) {
    const { bot, events, push } = withWhisper(() => text, Mock);
    await bot.voiceReady();
    push(8, true);
    // A partial command can be continued past the short navigation pause.
    push(44);
    await tick();
    assert.deepEqual(events, []);
    push(1);
    await tick();
    assert.deepEqual(events, ["frame"]);
    assert.deepEqual(bot.server.messages.at(-1).p.input, [
      { type: "image", url: "sample" },
      { type: "text", text, text_elements: [] },
    ]);
  }
});
test("ChatGPT drops paused, corrected and stopped Whisper requests", async () => {
  for (const action of ["close", "interrupt"]) {
    for (const quiet of [6, 13]) {
      const late = Promise.withResolvers();
      const { bot, events, push, signals } = withWhisper((n) =>
        n === 1 ? "Open Chrome." : late.promise,
      );
      await bot.voiceReady();
      push(9, true);
      push(10);
      await tick();
      push(6, true);
      push(quiet);
      await tick();
      bot[action]();
      late.resolve("New tab.");
      await tick();
      assert.equal(signals.length, 2);
      assert(signals.every((s) => s.aborted));
      assert.deepEqual(events, []);
      assert(!bot.server.messages.some((m) => m.method === "turn/start"));
    }
  }
});
test("an unavailable local server cannot switch ChatGPT back to uploading microphone audio", async () => {
  const { bot, events } = client(Mock, {
    localVoice: true,
    request: async () => Response.json({}, { status: 503 }),
  });
  await assert.rejects(bot.voiceReady(), /whisper-server/);
  await assert.rejects(
    bot.ask(null, "data:audio/wav;base64,AQ=="),
    /speech recognition failed/,
  );
  assert.deepEqual(events, []);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
  await bot.ask("What is on my screen?");
  assert.deepEqual(events, ["frame"]);
});
test("ChatGPT can correct an oversized batch once before any actions run", async () => {
  const { bot, events } = client();
  await bot.ask("play");
  const moves = Array.from({ length: 8 }, () => ({
    action: "press",
    text: "down",
  }));
  const oversized = {
    ...tool,
    params: {
      ...tool.params,
      arguments: { steps: [...moves, { action: "wait", seconds: 0.3 }] },
    },
  };
  await bot.receive(oversized);
  assert.deepEqual(events, ["frame"]);
  const { id, result } = bot.server.messages.at(-1);
  assert.equal(id, oversized.id);
  assert.equal(result.success, false);
  assert.match(
    result.contentItems[0].text,
    /at most 8 actions including waits/,
  );
  await bot.receive({
    ...tool,
    id: 2,
    params: { ...tool.params, arguments: { steps: moves } },
  });
  assert.deepEqual(events, ["frame", moves, "frame"]);
  await assert.rejects(bot.receive({ ...oversized, id: 3 }), /Expected 1–8/);
  assert.deepEqual(events, ["frame", moves, "frame"]);
});
test("local speech segmentation rejects short noises and sends a WAV after pause", () => {
  const clips = [];
  let starts = 0;
  const speech = new Speech(
    () => starts++,
    (url) => clips.push(Buffer.from(url.split(",")[1], "base64")),
  );
  const quiet = Buffer.alloc(960);
  const loud = Buffer.alloc(960, 20);
  speech.push(loud);
  for (let i = 0; i < 30; i++) speech.push(quiet);
  assert.equal(starts, 0);
  for (let i = 0; i < 10; i++) speech.push(loud);
  for (let i = 0; i < 18; i++) speech.push(quiet);
  assert.equal(starts, 1);
  assert.equal(clips.length, 1);
  assert.equal(clips[0].toString("ascii", 0, 4), "RIFF");
  assert.equal(clips[0].readUInt32LE(24), 24000);
  assert.equal(clips[0].readUInt32LE(40), clips[0].length - 44);
});
test("Fast requires an advertised tier and explicit selection", async () => {
  class Fast extends Mock {
    async request(method, p) {
      const result = await super.request(method, p);
      if (method === "model/list")
        result.data[0].serviceTiers = [{ id: "priority", name: "Fast" }];
      return result;
    }
  }
  for (const [transport, speed, expected] of [
    [Fast, "priority", "priority"],
    [Mock, "priority", undefined],
    [Fast, "", undefined],
  ]) {
    const { bot } = client(transport, { speed });
    await bot.ask("test");
    assert.equal(bot.server.messages.at(-1).p.serviceTierForTurn, expected);
    assert.equal(bot.speech.pauseBlocks, expected ? 13 : 18);
  }
});

test("ChatGPT routes numbered Whisper commands locally", async () => {
  const { bot, events } = withWhisper(() => "Show numbers.");
  bot.numbers = async (text) => "Local: " + text;
  await bot.ask(null, "data:audio/wav;base64,AA==");
  assert.deepEqual(events, ["Local: Show numbers"]);
  assert(!bot.server.messages.some((m) => m.method === "turn/start"));
});
