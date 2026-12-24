const test = require("node:test");
const assert = require("node:assert/strict");
const { setImmediate: tick } = require("node:timers/promises");
const { endpoint } = require("../app/local-services");
const LocalVision = require("../app/local-vision");
const { Vercel, CustomGateway } = require("../app/vercel");
const { OpenRouter } = require("../app/openrouter");

function setup(Client, recognize, partial) {
  const actions = [],
    signals = [],
    errors = [];
  const client = new Client(
    null,
    {
      baseUrl: "https://gateway.example.com/v1",
      partial,
      arm() {},
      cancel() {},
      status() {},
      done() {},
      error: (message) => errors.push(message),
      frame: assert.fail,
      act: async (steps, local) => {
        assert.equal(local, true);
        actions.push(...steps);
      },
    },
    async (url, options) => {
      signals.push(options.signal);
      assert.equal(url, endpoint("whisper") + "/inference");
      const text = await recognize(signals.length);
      return Response.json({ text });
    },
  );
  const input = (n, loud = false) => {
    const frame = Buffer.alloc(client.rate / 25, loud ? 20 : 0);
    for (let i = 0; i < n; i++) client.audio(frame);
  };
  input(10, true);
  return { client, input, actions, signals, errors };
}

for (const Client of [LocalVision, Vercel, CustomGateway]) {
  test(
    Client.name +
      " explains an empty Whisper result and accepts the next command",
    async () => {
      const replies = [],
        previews = [];
      const transcripts = ["open docs", "[BLANK_AUDIO]", "   ", "Scroll down."];
      const { client, input, actions, signals, errors } = setup(
        Client,
        (n) => transcripts[n - 1],
        (text) => previews.push(text),
      );
      client.done = (text) => replies.push(text);
      // Speak long enough to show a preview before the pause.
      input(12, true);
      await tick();
      assert.deepEqual(previews, ["open docs"]);
      input(12);
      await tick();
      assert.deepEqual(replies, []);
      input(1);
      await tick();
      assert.equal(signals.length, 3);
      assert.deepEqual(actions, []);
      assert.deepEqual(previews, ["open docs", ""]);
      assert.deepEqual(replies, [
        "Whisper didn’t recognize a command. Try again or type it.",
      ]);

      input(10, true);
      input(13);
      await tick();
      assert.deepEqual(previews, ["open docs", "", "Scroll down"]);
      assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " transcribes locally during the pause and waits to act",
    async () => {
      const { input, signals, actions, errors } = setup(
        Client,
        () => "Scroll down.",
      );
      input(5);
      assert.equal(signals.length, 0);
      input(7);
      await tick();
      assert.equal(signals.length, 1);
      assert.deepEqual(actions, []);
      input(1);
      await tick();
      assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
      assert.equal(signals.length, 1);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " reports an early Whisper timeout once without retrying",
    async () => {
      const late = Promise.withResolvers();
      const { client, input, signals, actions, errors } = setup(
        Client,
        () => late.promise,
      );
      const { translate } = require("../app/i18n");
      client.tr = (key, values) => translate("zh-Hans", key, values);
      input(13);
      late.reject(new DOMException("deadline", "TimeoutError"));
      await tick();
      assert.equal(signals.length, 1);
      assert.deepEqual(actions, []);
      assert.deepEqual(errors, [
        "本地 Whisper 超过 30 秒未完成识别。请缩短指令或换用更小的 Whisper 模型。",
      ]);
    },
  );

  test(
    Client.name + " drops the first transcript when speech resumes",
    async () => {
      const { input, signals, actions, errors } = setup(Client, (n) =>
        n === 1 ? "Click." : "Scroll up.",
      );
      input(12);
      await tick();
      input(5, true);
      assert(signals[0].aborted);
      input(13);
      await tick();
      assert.deepEqual(actions, [{ action: "scroll", dy: -600 }]);
      assert.equal(signals.length, 2);
      assert.deepEqual(errors, []);
    },
  );

  test(
    Client.name + " cancels a late transcript before and after the pause",
    async () => {
      for (const quiet of [6, 13]) {
        const late = Promise.withResolvers();
        const { client, input, signals, actions, errors } = setup(
          Client,
          () => late.promise,
        );
        input(quiet);
        client.close();
        late.resolve("Click.");
        await tick();
        assert.equal(signals.length, 1);
        assert(signals[0].aborted);
        assert.deepEqual(actions, []);
        assert.deepEqual(errors, []);
      }
    },
  );
}

test("a Simplified Whisper transcript stays local with Traditional Chinese selected", async () => {
  const { client, input, actions, errors } = setup(
    CustomGateway,
    () => "向下滚动。",
  );
  client.language = "zh-Hant";
  input(13);
  await tick();
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
});

test("a Chinese Chrome transcript opens locally without a frame or gateway request", async () => {
  const { client, input, signals, actions, errors } = setup(
    CustomGateway,
    () => "打开 Chrome。",
  );
  client.language = "zh-Hant";
  input(13);
  await tick();
  assert.deepEqual(errors, []);
  assert.equal(signals.length, 1);
  assert.deepEqual(actions, [{ action: "open", text: "chrome" }]);
});

test("an early timeout is discarded if the speaker resumes", async () => {
  const { input, signals, actions, errors } = setup(LocalVision, (n) => {
    if (n === 1) throw new DOMException("deadline", "TimeoutError");
    return "Scroll down.";
  });
  input(6);
  await tick();
  assert.deepEqual(errors, []);
  input(5, true);
  input(13);
  await tick();
  assert.equal(signals.length, 2);
  assert.deepEqual(errors, []);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
});

test("a failed early request retries only the completed clip", async () => {
  const { input, signals, actions, errors } = setup(LocalVision, (n) => {
    if (n === 1) throw Error("transient");
    return "Scroll down.";
  });
  input(12);
  await tick();
  assert.equal(signals.length, 1);
  input(1);
  await tick();
  assert.equal(signals.length, 2);
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
  assert.deepEqual(errors, []);
});

test("long speech and repeated pauses bound the amount of early local work", async () => {
  for (const long of [true, false]) {
    const { input, signals, actions } = setup(LocalVision, () => "Scroll up.");
    if (long) input(150, true);
    for (let pause = 0; pause < 4; pause++) {
      input(8);
      input(4, true);
    }
    await tick();
    assert.equal(signals.length, long ? 0 : 2);
    assert(signals.every((s) => s.aborted));
    assert.deepEqual(actions, []);
    input(13);
    await tick();
    assert.equal(signals.length, long ? 1 : 3);
    assert.deepEqual(actions, [{ action: "scroll", dy: -600 }]);
  }
});

test("speech reports partial text while the user speaks", async () => {
  const { Speech } = require("../app/speech");
  const partials = [];
  const speech = new Speech(
    () => {},
    () => {},
    undefined,
    16000,
  );
  speech.useLocalTranscription(
    async () => "open discord",
    (text) => partials.push(text),
  );
  const loud = Buffer.alloc(16000 / 25, 20);
  for (let i = 0; i < 20; i++) speech.push(loud);
  await tick();
  assert.deepEqual(partials, ["open discord"]);
});

test("a remote audio provider gets no speculative request", async () => {
  const { client, input, signals, actions } = setup(OpenRouter, assert.fail);
  input(client.speech.pauseBlocks - 1);
  await tick();
  client.close();
  assert.equal(signals.length, 0);
  assert.deepEqual(actions, []);
});

test("a 400 ms hesitation keeps an incomplete click open for a correction", async () => {
  const { input, actions, signals, errors } = setup(LocalVision, (n) =>
    n === 1 ? "Click." : "Neeche karo.",
  );
  input(20);
  await tick();
  assert.deepEqual(actions, []);
  input(8, true);
  assert.equal(signals[0].aborted, true);
  input(13);
  await tick();
  assert.deepEqual(actions, [{ action: "scroll", dy: 600 }]);
  assert.deepEqual(errors, []);
});
test("checking a short command never consumes a scroll follow-up or commits a partial click", () => {
  const { LocalCommands } = require("../app/commands");
  const shortcuts = new LocalCommands();
  shortcuts.completed({ action: "scroll", dy: -600 });
  assert.equal(shortcuts.complete("click karo"), false);
  assert.equal(shortcuts.complete("Type hello"), false);
  assert.equal(shortcuts.complete("Chrome kholo"), true);
  assert.equal(shortcuts.complete("a little more"), true);
  assert.deepEqual(shortcuts.match("a little more"), {
    action: "scroll",
    dy: -200,
  });
});
test("the local recognizer never executes a late guess after Stop in the extended pause", async () => {
  const { client, input, signals, actions } = setup(
    LocalVision,
    () => "Click.",
  );
  input(25);
  await tick();
  client.close();
  assert.equal(signals[0].aborted, true);
  assert.deepEqual(actions, []);
});
test("self correction resolves exact app launches, leaving dictation and ambiguous text intact", () => {
  const { correctedLaunch, declinedAction } = require("../app/commands");
  assert.equal(
    correctedLaunch("Chrome kholo… nahi, Paint kholo", "auto", "win32"),
    "Paint kholo",
  );
  for (const literal of [
    "Likho Chrome mat kholo",
    "Type do not click",
    "Chrome kholo nahi pata",
    "Open chrome, no, write code",
  ]) {
    assert.equal(correctedLaunch(literal, "auto", "win32"), literal);
    assert.equal(declinedAction(literal), false);
  }
});

test("negated local speech does not start a fallback model turn", async () => {
  for (const Client of [LocalVision, Vercel, CustomGateway]) {
    const { client, input, actions, errors } = setup(
      Client,
      () => "Chrome mat kholo",
    );
    const replies = [];
    client.done = (text) => replies.push(text);
    input(45);
    await tick();
    assert.deepEqual(actions, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(replies, ["No action taken."]);
  }
});
