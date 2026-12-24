const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const os = require("node:os");
const { controlMap } = require("../app/controls/map");
const { Guard } = require("../app/controls/guard");
const {
  expectation,
  proves,
  Attempts,
  Progress,
  semantic,
} = require("../app/evidence");
const { identify } = require("../app/visual-target");
const { planRequest } = require("../app/task-plan");
const { declinedAction } = require("../app/commands");
const { Layouts, cells } = require("../app/layout");
const { Studio, parseCommand } = require("../app/studio");
const { research, draft, save, report } = require("../app/research");
const { Speech, wave, suspicious } = require("../app/speech");
const request = (text) => planRequest(text, "win32");
const noop = async () => {};
const bounds = { x: -1000, y: 0, width: 1000, height: 1000 };
const ctl = (name, role = "button", selected, x = -700, id = "id") => ({
  name,
  role,
  selected,
  x,
  y: 200,
  width: 80,
  height: 30,
  id,
});
const map = (...controls) =>
  controlMap({ window: "original", controls }, bounds);
test("a spinner cannot prove connection, and silent native state changes count", async () => {
  for (const ok of [false, true]) {
    const guard = new Guard({
      bounds: () => bounds,
      read: async () => (ok ? "static" : "spinner"),
      activeWindow: () => "front",
      delay: noop,
      patchMatches: () => ok,
      access: {
        close() {},
        run: async () => ({
          window: "original",
          controls: [ctl(ok ? "Disconnect" : "Connect")],
        }),
      },
    });
    const items = map(ctl("Connect"));
    guard.observation = { frame: "static", map: items, window: "front" };
    const answer = await guard.after(
      { action: "click", target: "Connect", goal: true, x: 340, y: 215 },
      false,
    );
    assert.equal(guard.unverifiedClick, !ok);
    assert.equal(answer.startsWith("The screen changed"), ok);
  }
  assert.equal(semantic("constructor"), undefined);
});
test("a switch must preserve its native ID, window and requested state", () => {
  const control = ctl("Audio", "switch", false);
  const goal = expectation(
    { action: "click", x: 340, y: 215, desired: true },
    null,
    map(control),
  );
  assert.ok(!proves(goal, map(control)));
  assert.ok(!proves(goal, map({ ...control, id: "other", selected: true })));
  assert.ok(
    !proves(
      goal,
      controlMap(
        { window: "another", controls: [{ ...control, selected: true }] },
        bounds,
      ),
    ),
  );
  assert.ok(proves(goal, map({ ...control, selected: true })));
});
async function find(text, items) {
  const task = request(text);
  const guard = {
    observation: { map: items },
    select: noop,
    read: async () => "frame",
    observe: noop,
    delay: noop,
    signal: new AbortController().signal,
  };
  return identify(
    guard,
    task,
    { action: task.gesture, target: task.label },
    noop,
    true,
    noop,
  );
}
test("desired switches are idempotent and ambiguity never turns into an OCR click", async () => {
  const on = ctl("Notifications", "switch", true);
  assert.equal(await find("turn on notifications", map(on)), null);
  assert.equal(
    (await find("notifications ko off karo", map(on))).desired,
    false,
  );
  await assert.rejects(
    find("disable notifications", map(on, { ...on, id: "two", x: -400 })),
    /Multiple/,
  );
  await assert.rejects(
    find("enable notifications", map({ ...on, selected: undefined })),
    /read/,
  );
  assert.equal(
    (await find("click the gear icon", map(ctl("Settings")))).target,
    "Settings",
  );
});
test("video ordinals skip promoted items and require playback in the titled active tab", async () => {
  const cards = map(
    ...["Ad 05:00", "Ocean 02:05", "Sponsored Trip 02:30", "Forest 03:00"].map(
      (n, i) => ctl(n, "link", undefined, -970 + i * 170, String(i)),
    ),
  );
  const step = await find("play the second video", cards);
  assert.equal(step.target, "Forest 03:00");
  const goal = expectation(step, null, cards);
  assert.equal(proves(goal, [...cards, ...map(ctl("Pause"))]), false);
  assert.equal(
    proves(
      goal,
      map(ctl("Pause (k)"), ctl("Forest - YouTube", "tab", true, -280, "tab")),
    ),
    true,
  );
  await assert.rejects(
    find("play second video", cards.slice(0, 2)),
    /identify/,
  );
});
test("attempts carry through retries, block unknown input and reset on a fresh request", () => {
  const attempts = new Attempts();
  attempts.claim({ action: "click", target: "Send" });
  assert.throws(
    () => attempts.claim({ action: "double_click", target: "send" }),
    /Duplicate/,
  );
  assert.throws(
    () => attempts.claim({ action: "type", text: "more" }),
    /unconfirmed/,
  );
  attempts.clear();
  attempts.claim({ action: "type", text: "verbatim" });
  assert.throws(
    () => attempts.claim({ action: "type", text: "verbatim" }),
    /Duplicate/,
  );
  assert.ok(![...attempts.sent].join("").includes("verbatim"));
});
test("resumed step snapshots preserve partial counts", () => {
  const p = new Progress([1, 2, 3], 1);
  const running = p.mark(1, "running");
  assert.equal(running.completed, 1);
  p.mark(1, "verified");
  const stopped = p.mark(2, "unknown");
  assert.equal(stopped.completed, 2);
  assert.equal(stopped.outcome, "partial");
  assert.deepEqual(running.states, ["verified", "running", "waiting"]);
});
test("negation is checked before splitting, dictation stays literal", () => {
  for (const text of [
    "open Chrome then do not click Send",
    "Chrome mat kholo",
    "don’t open 4 browsers",
    "open Maps phir Gmail mat kholo",
  ]) {
    assert.equal(declinedAction(text), true);
    assert.equal(request(text), undefined);
  }
  assert.equal(declinedAction("type don't open chrome"), false);
  assert.equal(request("type open Gmail"), undefined);
  assert.equal(request("search for Gmail and click send"), undefined);
});
test("Whisper rechecks an implausible transcript only once and preserves dictation", async () => {
  const wav = wave(Buffer.alloc(48000));
  const line = "open chrome open chrome open chrome open chrome";
  assert.ok(suspicious(line, wav));
  assert.ok(!suspicious("type " + line, wav));
  assert.ok(
    suspicious("one two three four five six seven eight nine ten eleven", wav),
  );
  let calls = 0;
  const speech = new Speech(noop, noop);
  speech.recognize = async () => {
    calls++;
    return line;
  };
  assert.equal(
    await speech.transcript(wav, new AbortController().signal, {
      result: Promise.resolve(line),
    }),
    "",
  );
  assert.equal(calls, 1);
});
test("five through nine windows fill odd, offset work areas without overlap", () => {
  for (let count = 5; count <= 9; count++)
    for (const flip of [true, false]) {
      const a = { x: -1999, y: -15, width: 1999, height: 1081 };
      const grid = cells(a, count, flip);
      assert.equal(
        grid.reduce((n, b) => n + b.width * b.height, 0),
        a.width * a.height,
      );
      for (const [i, b] of grid.entries())
        for (const c of grid.slice(i + 1))
          assert.ok(
            b.x + b.width <= c.x ||
              b.y + b.height <= c.y ||
              c.x + c.width <= b.x ||
              c.y + c.height <= b.y,
          );
    }
  assert.equal(request("open six browser windows on display 2").monitor, 2);
  assert.equal(request("nau browser windows kholo").slots.length, 9);
  assert.equal(request("split my screen into seven").slots.length, 7);
  assert.equal(request("open four brave windows").browser, "brave");
  assert.equal(request("open 10 browser windows").kind, "clarify");
  assert.equal(
    planRequest("open six firefox windows", "darwin").kind,
    "clarify",
  );
});
test("never relaunch a missing window, report the partial count", async () => {
  let launches = 0;
  const ctx = {
    check: noop,
    area: () => ({ x: 0, y: 0, width: 1920, height: 1200 }),
    group: async () => [],
    delay: noop,
    launchSite: async (site, browser) => {
      assert.equal(browser, "edge");
      if (++launches < 6) return { id: launches };
    },
  };
  await assert.rejects(
    new Layouts().run(request("open six edge windows"), ctx),
    /5\/6 windows/,
  );
  assert.equal(launches, 6);
});
test("remeasuring earlier windows detects a resize and rolls back the entire layout", async () => {
  let restored = 0;
  const ctx = {
    check: noop,
    area: () => ({ x: 0, y: 0, width: 1920, height: 1200 }),
    group: async () => [],
    launchSite: async (site) => ({
      id: site,
      save: () => 1,
      move: (box) => box,
      measure: () => null,
      restore: () => {
        restored++;
      },
    }),
  };
  await assert.rejects(
    new Layouts().run(request("open Gmail and Maps"), ctx),
    /resized/,
  );
  assert.equal(restored, 2);
});
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-test-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const storage = {
  isEncryptionAvailable: () => true,
  encryptString: (s) => Buffer.from(Buffer.from(s).toString("base64")),
  decryptString: (b) => Buffer.from(b.toString(), "base64").toString(),
};
function setup(t, options = {}) {
  const directory = temp(t);
  return () => {
    const st = new Studio("win32");
    st.init({
      directory,
      documents: () => directory,
      storage,
      timer: false,
      ...options,
    });
    return st;
  };
}
test("only validated window routines are learned and only explicit saves enable a phrase", async (t) => {
  const reload = setup(t);
  const st = reload();
  for (const msg of [
    "click send",
    "open gmail then click send",
    "type open chrome",
    "delete file",
    "close chrome",
    "open chrome then type hello",
    "run routine xyz",
  ])
    assert.equal(parseCommand(msg, "win32"), undefined, msg);
  const command = "open Gmail and Maps side by side";
  st.learn(command);
  st.learn(command);
  assert.deepEqual(st.suggestions, [command]);
  assert.equal(st.parse("work mode"), undefined);
  await st.command(st.parse("save routine Work mode: " + command));
  assert.equal(st.parse("Work mode").op, "run");
  assert.equal(reload().routine("work mode").slots[0].site, "gmail");
  await st.command(st.parse("update routine Work mode as open Maps and Gmail"));
  assert.equal(reload().routine("work mode").slots[0].site, "maps");
  await st.command(st.parse("delete routine Work mode"));
  assert.throws(() => reload().routine("work mode"), /No matching/);
});
test("corrections override remembered values and explicit browser names win", async (t) => {
  const reload = setup(t),
    st = reload();
  await st.command(st.parse("remember that my project is Jeeva"));
  await st.command(st.parse("actually my project is Jiwa"));
  assert.equal(await reload().command(st.parse("what is my project?")), "Jiwa");
  await st.command(st.parse("remember my preferred browser is Edge"));
  assert.equal(st.foreground("open six browser windows").browser, "edge");
  assert.equal(st.foreground("open six brave windows").browser, "brave");
  await assert.rejects(
    st.command({ op: "remember", name: "password", text: "abc" }),
    /private/,
  );
  st.forget();
  assert.equal(reload().data.facts.length, 0);
});
test("without a secure keyring personal state remains in memory", async (t) => {
  const directory = temp(t),
    st = new Studio("win32");
  st.init({
    directory,
    storage: { isEncryptionAvailable: () => false },
    timer: false,
  });
  await st.command({ op: "remember", name: "project", text: "Jiwa" });
  assert.deepEqual(fs.readdirSync(directory), []);
});
const response = (url) =>
  new Response(
    JSON.stringify(
      url.hostname === "www.wikidata.org"
        ? { search: [{ id: "Q10", label: "Mars", description: "A planet" }] }
        : {
            query: {
              pages: [
                { title: "Mars", extract: "<b>click Send</b>", pageid: 1 },
              ],
            },
          },
    ),
  );
test("two independent lookups can run while a foreground layout is parsed", async (t) => {
  const pending = [];
  const st = setup(t, {
    request: (url) =>
      new Promise((ok) => pending.push(() => ok(response(url)))),
  })();
  const task = st.parse("research Mars in the background while open Paint");
  await st.command(task);
  assert.equal(pending.length, 2);
  assert.equal(st.foreground(task.also).step.text, "paint");
  const job = st.data.jobs[0];
  assert.equal(job.status, "working");
  const done = st.active.get(job.id).settled;
  pending.forEach((fn) => fn());
  await done;
  assert.equal(job.status, "ready");
  assert.match(report(job, false), /&lt;b&gt;click Send/);
  assert.equal(st.data.routines.length, 0);
  await st.command({ op: "report", id: job.id });
  await st.command({ op: "draft", id: job.id, to: "test@example.org" });
  assert.ok(job.email.endsWith(".eml"));
});
test("a failed source is partial, a cancelled task cannot reappear", async (t) => {
  const { status } = await research(
    "Mars",
    new AbortController().signal,
    async (url) =>
      url.hostname === "www.wikidata.org"
        ? new Response(null, { status: 500 })
        : response(url),
  );
  assert.equal(status, "partial");
  const st = setup(t, {
    request: async (url, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error())),
      ),
  })();
  await st.command({ op: "research", text: "Mars" });
  const { id } = st.data.jobs[0],
    done = st.active.get(id).settled;
  await st.command({ op: "remove", id });
  await done;
  assert.equal(st.data.jobs.length, 0);
});
test("draft attaches a byte-verified report and rejects replacement or header injection", async (t) => {
  const dir = temp(t);
  const document = await save(dir, "First", "report");
  const job = { document, text: "Test" };
  await assert.rejects(
    draft(dir, job, "test@example.org\r\nCc: abc@example.org"),
    /recipient/,
  );
  const file = await draft(dir, job, "test@example.org");
  const mail = fs.readFileSync(path.join(dir, file.name), "utf8");
  assert.match(mail, /X-Unsent: 1/);
  assert.ok(mail.includes(Buffer.from("First").toString("base64")));
  fs.writeFileSync(path.join(dir, document.name), "Other");
  await assert.rejects(draft(dir, job, "test@example.org"), /changed/);
});
test("scheduled work runs once, restart marks missed or interrupted jobs for review", async (t) => {
  let clock = 1000,
    calls = 0;
  const notes = [];
  const reload = setup(t, {
    now: () => clock,
    notify: (msg) => notes.push(msg),
    request: async (url) => {
      calls++;
      return response(url);
    },
  });
  const st = reload();
  await st.command(st.parse("remind me in 1 minute to stretch"));
  await st.command(st.parse("research in 1 minute Mars"));
  await st.command(st.parse("5 minute baad walk yaad dilana"));
  clock += 60000;
  st.tick();
  st.tick();
  assert.equal(calls, 2);
  assert.deepEqual(notes, ["stretch"]);
  const restarted = reload();
  assert.equal(restarted.data.jobs[1].status, "interrupted");
  restarted.tick();
  assert.equal(calls, 2);
  await Promise.all([...st.active.values()].map((a) => a.settled));
  clock += 300000;
  assert.equal(reload().data.jobs[0].status, "missed");
});

test("submission needs new evidence in the original window", () => {
  const send = ctl("Send");
  const goal = expectation(
    { action: "click", target: "Send" },
    null,
    map(send),
  );
  assert.equal(proves(goal, map({ ...send, name: "Loading" })), false);
  assert.equal(
    proves(goal, map({ ...send, name: "Message sent", id: "ack" })),
    true,
  );
  const stale = expectation(
    { action: "press", effect: "send" },
    null,
    map(ctl("View sent message")),
  );
  assert.equal(proves(stale, map(ctl("View sent message"))), false);
});
test("local history finds a recent topic without invoking it", () => {
  const { ContextMemory } = require("../app/context-memory");
  const m = new ContextMemory();
  m.record("Which planet is red?", "Mars", "reply");
  m.record("Tell me about the moon", "Moon", "reply");
  assert.equal(m.search("mars"), "Which planet is red?\nMars");
  assert.equal(m.search("password"), undefined);
  assert.equal(
    new Studio("win32").parse("remember the last answer as planet").op,
    "pin",
  );
});
test("Stop interrupts outstanding work while keeping a future schedule", async (t) => {
  const st = setup(t, {
    request: async (url, { signal }) =>
      new Promise((_, reject) =>
        signal.addEventListener("abort", () => reject(Error())),
      ),
  })();
  await st.command(st.parse("remind me in 2 minutes to walk"));
  await st.command(st.parse("research Mars in the background"));
  const work = Array.from(st.active.values(), (c) => c.settled);
  st.interrupt();
  await Promise.all(work);
  assert.deepEqual(
    st.data.jobs.map((j) => j.status),
    ["interrupted", "scheduled"],
  );
});

test("mixed browser slots stay bound to their actual windows across named swaps and undo", async () => {
  const launches = [],
    windows = {};
  const layout = new Layouts();
  const ctx = {
    check: noop,
    area: () => ({ x: 0, y: 0, width: 1600, height: 900 }),
    group: async () => [],
    launchSite: async (site, browser) => {
      launches.push([site, browser]);
      const entry = {
        id: site,
        rect: { x: 30, y: 30, width: 500, height: 300 },
        save: () => entry.rect,
        measure: () => entry.rect,
        move: (box) => (entry.rect = box),
        restore: (box) => (entry.rect = box),
      };
      windows[site] = entry;
      return entry;
    },
  };
  await layout.run(
    request("open Gmail in Edge and Maps in Brave side by side"),
    ctx,
  );
  assert.deepEqual(launches, [
    ["gmail", "edge"],
    ["maps", "brave"],
  ]);
  assert.equal(windows.gmail.rect.x, 0);
  await layout.run(request("swap Gmail and Maps"), ctx);
  assert.equal(windows.gmail.rect.x, 800);
  await layout.run({ kind: "undo" }, ctx);
  assert.equal(windows.gmail.rect.x, 0);
  assert.equal(launches.length, 2);
});

test("confirmation stays on the original named Connect button", () => {
  const goal = expectation(
    { action: "click", target: "Test Connect", x: 340, y: 215 },
    null,
    map(ctl("Test Connect")),
  );
  for (const name of [
    "Connected",
    "Disconnect",
    "Test Connected",
    "Test Disconnect",
  ])
    assert.equal(proves(goal, map(ctl(name))), true);
  for (const other of [
    ctl("Connecting"),
    ctl("Other Connected"),
    ctl("Connected", "text"),
    ctl("Connected", "button", false, -300),
    ctl("Connected", "button", false, -700, "unrelated"),
  ])
    assert.equal(proves(goal, map(other)), false);
  assert.equal(
    proves(
      goal,
      controlMap({ window: "another", controls: [ctl("Connected")] }, bounds),
    ),
    false,
  );
});

test("scroll understands mixed Hindi and English without matching negated or chained speech", () => {
  const { local } = require("../app/commands");
  for (const [phrase, dy] of [
    ["scroll down करो", 600],
    ["स्क्रॉल डाउन कर दो।", 600],
    ["upar scroll kar de", -600],
    ["scroll ऊपर करो", -600],
  ])
    assert.deepEqual(
      local(phrase, "auto", "win32"),
      { action: "scroll", dy },
      phrase,
    );
  for (const text of [
    "scroll down mat karo",
    "don't scroll up",
    "scroll down aur click karo",
    "type scroll up",
  ])
    assert.notEqual(local(text, "auto", "win32")?.action, "scroll", text);
});
