const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { isWorkflow, workflow } = require("../app/workflows");
const { maxSteps } = require("../app/commands");
const ChatCompletions = require("../app/chat-completions");
const LocalVision = require("../app/local-vision");

function setup(t, check = async () => {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "workflows-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const controller = new AbortController();
  const actions = [];
  let frame = 0;
  const guard = {
    signal: controller.signal,
    read: async () => String(++frame),
    map: async () => [],
    access: { run: async (method) => method === "matches" },
    async observe(frame) {
      this.observation = { frame, map: this.map() };
    },
  };
  const options = {
    directory,
    guard,
    async run(steps, resolveStep) {
      for (const step of steps) {
        const action = await resolveStep(step, check);
        if (action) actions.push(action);
        if (guard.unverified) break;
      }
    },
  };
  return {
    file: path.join(directory, "workflows.json"),
    actions,
    controller,
    guard,
    options,
    run: (text, voice = false) => workflow(text, { ...options, voice }),
  };
}

test("definitions survive a reload without persisting replay inputs", async (t) => {
  const { run, actions, file } = setup(t);
  assert.equal(await run("list workflows"), "No saved workflows");
  await run('save workflow find-text ["find on page","type {{query}}"]');
  const before = fs.readFileSync(file, "utf8");
  if (process.platform !== "win32")
    assert.equal(fs.statSync(file).mode & 0o077, 0);
  assert.equal(actions.length, 0);
  assert.equal(await run("List workflows.", true), "find-text");
  await run("Run workflow find text with Apples then press Enter.", true);
  assert.deepEqual(actions, [
    { action: "press", text: "primary+f" },
    { action: "type", text: "Apples then press Enter" },
  ]);
  assert.equal(fs.readFileSync(file, "utf8"), before);
  await assert.rejects(
    run('save workflow find-text ["scroll down"]'),
    /exists/,
  );
  await assert.rejects(run("delete workflow find-text", true), /Type changes/);
  await run("delete workflow find-text");
  await assert.rejects(run("run workflow find-text"), /not found/);
});

test("bad definitions and missing or extra inputs fail before the first action", async (t) => {
  const { run, actions, file } = setup(t);
  for (const text of [
    "save workflow ../notes []",
    "save workflow sample [",
    'save workflow sample ["zoom in","unknown"]',
    'save workflow sample ["type store me"]',
    'save workflow sample ["type {{bad name}}"]',
    'save workflow sample ["press {{key}}"]',
    'save workflow sample ["scroll down 4000"]',
    "save workflow sample " + JSON.stringify(Array(maxSteps + 1).fill("wait")),
  ]) {
    assert(isWorkflow(text));
    await assert.rejects(run(text));
  }
  assert(!isWorkflow("Explain how to run workflow examples"));
  assert(!fs.existsSync(file));
  await run('save workflow sample ["new tab","type {{one}}","type {{two}}"]');
  for (const suffix of [
    "",
    " with yes",
    ' {"one":"x","two":3}',
    ' {"one":"x","two":"y","z":"a"}',
    ' {"one":"x","__proto__":"z"}',
  ]) {
    await assert.rejects(run("run workflow sample" + suffix));
  }
  assert.equal(actions.length, 0);
  await run('run workflow sample {"one":"{{two}}","two":"click"}');
  assert.deepEqual(actions.slice(1), [
    { action: "type", text: "{{two}}" },
    { action: "type", text: "click" },
  ]);
  fs.writeFileSync(file, "{");
  await assert.rejects(run("delete workflow sample"), /JSON/);
  assert.equal(fs.readFileSync(file, "utf8"), "{");
});

function button(x) {
  return {
    name: "Reports",
    role: "button",
    left: x - 4,
    top: 30,
    w: 8,
    h: 20,
    x,
    y: 40,
    target: { window: "main", control: { id: String(x) } },
  };
}

test("replay waits for a delayed control and resolves the click again after movement", async (t) => {
  const { run, actions, guard } = setup(t);
  const snapshots = [[], [button(80)], [button(100)]];
  guard.map = async () => snapshots.shift();
  await run('save workflow choose ["wait for {{label}}","click {{label}}"]');
  await run("run workflow choose with reports");
  assert.deepEqual(actions, [{ action: "click", x: 100, y: 40 }]);
  assert.equal(snapshots.length, 0);
});

test("a matching name in a replacement window cannot satisfy a checked click", async (t) => {
  const { run, actions, guard } = setup(t);
  const other = button(100);
  other.target.window = "second";
  const snapshots = [[button(80)], [other]];
  guard.map = async () => snapshots.shift();
  await run('save workflow select ["expect Reports","click Reports"]');
  await assert.rejects(run("run workflow select"), /window changed/);
  assert.equal(actions.length, 0);
});

test("a later condition cannot rebind the window selected by the first", async (t) => {
  const { run, actions, guard } = setup(t);
  const other = button(100);
  other.target.window = "replacement";
  const operations = [];
  guard.access.run = async (method, target) => {
    operations.push([method, target.window]);
    return true;
  };
  for (const condition of ["wait for Reports", "expect Reports"]) {
    const snapshots = [[button(80)], [other], [other]];
    guard.map = async () => snapshots.shift();
    await run(
      'save workflow select ["expect Reports","' +
        condition +
        '","click Reports"]',
    );
    await assert.rejects(run("run workflow select"), /window changed/);
    assert.deepEqual(operations.splice(0), [["matches", "main"]]);
    assert.deepEqual(actions, []);
    await run("delete workflow select");
  }
});

test("duplicate, overlapping, missing and stale targets stop the replay", async (t) => {
  const { run, actions, guard } = setup(t);
  await run('save workflow choose ["click Reports","next tab"]');
  for (const rows of [
    [],
    [button(50), button(90)],
    [button(50), { ...button(50), name: "Other" }],
  ]) {
    guard.map = async () => rows;
    await assert.rejects(run("run workflow choose"), /one matching control/);
  }
  guard.map = async () => [button(50)];
  guard.access.run = async () => false;
  await assert.rejects(run("run workflow choose"), /target changed/);
  assert.equal(actions.length, 0);
});

test("a stopped workflow cannot resume when its pending observation resolves", async (t) => {
  const { run, guard, controller, actions } = setup(t);
  await run('save workflow inspect ["click Reports","new tab"]');
  const pending = Promise.withResolvers();
  const started = Promise.withResolvers();
  guard.map = () => {
    started.resolve();
    return pending.promise;
  };
  const result = run("run workflow inspect");
  await started.promise;
  controller.abort();
  pending.resolve([button(20)]);
  await assert.rejects(result, { name: "AbortError" });
  assert.equal(actions.length, 0);
});

test("takeover during a pause or control lookup prevents later steps", async (t) => {
  for (const step of ["wait", "wait for Reports", "expect Reports"]) {
    const { run, actions, guard } = setup(t, async () => {
      throw Error("Paused · You took control");
    });
    guard.map = async () => [button(100)];
    await run('save workflow guarded ["' + step + '","scroll down"]');
    await assert.rejects(run("run workflow guarded"), /You took control/);
    assert.deepEqual(actions, []);
  }
});

test("a failed check or unverified action skips remaining inputs", async (t) => {
  const { run, guard, actions, options } = setup(t);
  await run('save workflow inspect ["expect Reports","next tab","zoom in"]');
  await assert.rejects(run("run workflow inspect"), /matching control/);
  assert.equal(actions.length, 0);
  guard.map = async () => [button(20)];
  const execute = options.run;
  options.run = (steps, resolve) => {
    return execute(steps, async (...args) => {
      const action = await resolve(...args);
      if (action) guard.unverified = true;
      return action;
    });
  };
  assert.match(await run("run workflow inspect"), /paused/);
  assert.deepEqual(actions, [{ action: "press", text: "ctrl+tab" }]);
});

test("locally transcribed workflows stay out of provider requests and history", async (t) => {
  const { run, actions } = setup(t);
  await run('save workflow sample ["type {{value}}"]');
  for (const Client of [ChatCompletions, LocalVision]) {
    const results = [];
    const client = new Client(
      null,
      {
        status() {},
        arm() {},
        cancel() {},
        frame: assert.fail,
        error: assert.fail,
        workflow: (text) =>
          isWorkflow(text)
            ? run(text, true).catch((e) => e.message)
            : undefined,
        done: (text) => results.push(text),
      },
      assert.fail,
    );
    for (const text of [
      "Hey Opensky, please list workflows.",
      "Could you run workflow sample with Apples?",
      "Hey, Open Sky, can you please run workflow sample with My  File?",
      "Please run workflow missing with private input.",
      "Opensky, please delete workflow sample.",
      "Hey Opensky, could you save workflow test []?",
    ]) {
      client.speech.recognize = client.speech.transcript = async () => text;
      await client.ask(null, "audio");
    }
    assert.deepEqual(results, [
      "sample",
      "Workflow complete",
      "Workflow complete",
      "Workflow not found.",
      "Type changes to saved workflows in the bar.",
      "Type changes to saved workflows in the bar.",
    ]);
    assert.deepEqual(actions.splice(0), [
      { action: "type", text: "Apples" },
      { action: "type", text: "My  File" },
    ]);
    assert.deepEqual(client.history, []);
    client.close();
  }
});
