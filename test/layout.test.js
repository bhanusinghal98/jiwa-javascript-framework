const test = require("node:test");
const assert = require("node:assert/strict");
const { desktopRequest } = require("../app/desktop-voice");
const { Layouts, cells, layoutArea } = require("../app/layout");
const { macLayout } = require("../app/mac-layout");
const { LocalCommands, declinedAction } = require("../app/commands");
const parse = (text) => desktopRequest(text, "win32");
const work = { x: -1401, y: 31, width: 1401, height: 879 };

test("complete bilingual layout commands preserve order and screen choice", () => {
  assert.deepEqual(parse("Open Chrome and Notepad side by side on monitor 2"), {
    kind: "layout",
    apps: ["chrome", "notepad"],
    monitor: 2,
  });
  for (const text of [
    "पेंट को लेफ्ट और वीएस कोड को राइट लगा दो",
    "bhai, Paint ko left aur VS Code ko right laga do",
    "put VS Code on the right and Paint on the left",
  ])
    assert.deepEqual(parse(text).apps, ["paint", "vscode"]);
  assert.deepEqual(
    parse("Chrome, Notepad, Paint aur Calculator ko grid mein laga do").apps,
    ["chrome", "notepad", "paint", "calculator"],
  );
  assert.deepEqual(parse("क्रोम और नोटपैड को साइड बाय साइड लगा दो").apps, [
    "chrome",
    "notepad",
  ]);
  assert.deepEqual(
    desktopRequest("Safari and TextEdit side by side", "darwin").apps,
    ["browser", "notepad"],
  );
  assert.equal(parse("dono ko side by side laga do").kind, "pair");
  assert.equal(parse("Notepad aur Notes side by side").kind, "clarify");
});

test("dictation, unrelated app launches, negations and incomplete layouts stay out", () => {
  for (const text of [
    "type Chrome and Paint side by side",
    "open Chrome then open Notepad",
    "open chrome and paint",
    "open chrome side by side",
    "put Chrome left and Edge left",
    "don't arrange chrome and paint",
    "chrome aur paint side by side mat lagao",
    "click on Connect then type yes",
    "click the second tab",
    "click on the left",
    "click here",
    "click 2",
    "type click on Login",
    "click on it",
    "Click on Save instead of Send",
    "open Chrome and nowhere side by side",
  ])
    assert.equal(parse(text), undefined, text);
  assert.equal(declinedAction("Don't arrange Chrome and Paint"), true);
  assert.equal(
    declinedAction("Chrome aur Paint ko side by side mat lagao"),
    true,
  );
  assert.equal(
    desktopRequest("Chrome and Notepad side by side", "linux"),
    undefined,
  );
});

test("voice resolves named clicks and short scroll follow-ups expire", () => {
  assert.deepEqual(parse("Connect par double click karo"), {
    kind: "target",
    label: "connect",
    gesture: "double_click",
  });
  assert.equal(parse("right-click on Save").gesture, "right_click");
  assert.equal(parse("कनेक्ट पर क्लिक करो").gesture, "click");
  assert.equal(parse("thoda neeche scroll karo").dy, 200);
  assert.equal(parse("scroll up a lot").dy, -1200);
  let clock = 0;
  const commands = new LocalCommands(() => clock);
  assert.equal(commands.peek("thoda aur"), undefined);
  commands.completed({ action: "scroll", dy: -1200 });
  assert.equal(commands.peek("thoda aur").dy, -200);
  assert.equal(commands.match("थोड़ा और").dy, -200);
  assert.equal(commands.match("thoda aur"), undefined);
  commands.completed({ action: "scroll", dy: 200 });
  clock = 16000;
  assert.equal(commands.match("thoda aur"), undefined);
});

test("non-primary monitors use their own work area, scaling and negative origin", () => {
  const p = { id: 8, workArea: { x: 0, y: 0, width: 999, height: 720 } };
  const s = {
    getPrimaryDisplay: () => p,
    getAllDisplays: () => [{ id: 3, workArea: work, bounds: work }, p],
    dipToScreenRect: (_, rect) => ({ ...rect, width: rect.width * 2 }),
  };
  assert.deepEqual(layoutArea(s, undefined, "darwin"), p.workArea);
  assert.deepEqual(layoutArea(s, 2, "darwin"), work);
  assert.equal(layoutArea(s, 2, "win32").width, 2802);
  assert.throws(() => layoutArea(s, 3, "win32"), /not connected/);
  for (const count of [2, 3, 4])
    for (const flip of [true, false]) {
      const grid = cells(work, count, flip);
      assert.equal(grid.length, count);
      assert.equal(
        grid.reduce((n, b) => n + b.width * b.height, 0),
        work.width * work.height,
      );
      for (const [i, a] of grid.entries())
        for (const b of grid.slice(i + 1))
          assert.ok(
            a.x + a.width <= b.x ||
              b.x + b.width <= a.x ||
              a.y + a.height <= b.y ||
              b.y + b.height <= a.y,
          );
    }
});

function desk() {
  const apps = {};
  const log = [];
  let now = 0;
  const layouts = new Layouts(() => now);
  const add = (id) =>
    (apps[id] = {
      id,
      where: { x: 140, y: 150, width: 900, height: 700 },
      save() {
        if (this.gone) throw Error("closed");
        return this.where;
      },
      move(box) {
        log.push("move " + this.id);
        this.where = { ...box, width: Math.max(box.width, this.min || 0) };
        if (this.fail) throw Error("blocked");
        return this.where;
      },
      restore(rect) {
        log.push("restore " + this.id);
        this.where = rect;
      },
    });
  const ctx = {
    find: (name) => apps[name],
    open: (name) => {
      log.push("open " + name);
      add(name);
    },
    area: () => work,
    check: async () => {},
    delay: async () => {},
  };
  const run = (text) => layouts.run(parse(text), ctx);
  return { apps, add, ctx, layouts, run, log, tick: (ms) => (now += ms) };
}
test("open only missing apps, adjust a clamped width, swap and restore original handles", async () => {
  const { add, apps, run, log } = desk();
  const a = add("paint"),
    original = a.where;
  a.min = 822;
  await run("Paint aur Chrome side by side");
  const b = apps.chrome;
  assert.deepEqual(
    log.filter((t) => t.startsWith("open")),
    ["open chrome"],
  );
  assert.equal(b.where.x, a.where.x + 822);
  assert.equal(b.where.x + b.where.width, 0);
  const left = a.where;
  await run("swap sides");
  assert.equal(a.where.x, -822);
  assert.equal(b.where.x, work.x);
  await run("undo last layout");
  assert.deepEqual(a.where, left);
  await assert.rejects(run("undo last layout"), /Arrange/);
  assert.notDeepEqual(a.where, original);
});
test("undo restores each original position once, and never matches replacement apps by name", async () => {
  const { add, run, log } = desk();
  const a = add("chrome"),
    b = add("paint");
  const original = [a.where, b.where];
  await run("Chrome and Paint side by side");
  await run("pichla layout wapas lao");
  assert.deepEqual([a.where, b.where], original);
  await run("Chrome and Paint side by side");
  b.gone = true;
  add("paint");
  log.length = 0;
  await assert.rejects(run("undo layout"), /closed/);
  assert.deepEqual(log, []);
});
test("partial or impossible layouts roll back, Stop cancels even rollback", async () => {
  for (const mode of ["blocked", "oversize", "stop"]) {
    const { add, run, log, ctx } = desk();
    const a = add("paint"),
      b = add("notepad");
    const old = [a.where, b.where];
    if (mode === "blocked") b.fail = true;
    if (mode === "oversize") a.min = b.min = 810;
    if (mode === "stop")
      ctx.check = async () => {
        if (log.length) throw Error("Cancelled");
      };
    await assert.rejects(
      run("paint and notepad side by side"),
      /blocked|fit|Cancelled/,
    );
    if (mode === "stop") assert.deepEqual(log, ["move paint"]);
    else assert.deepEqual([a.where, b.where], old);
  }
});
test("no duplicate handles or moves before every window is ready", async () => {
  const { add, run, log, ctx } = desk();
  const a = add("chrome");
  ctx.find = () => a;
  await assert.rejects(
    run("Chrome and Paint side by side"),
    /different windows/,
  );
  assert.deepEqual(log, []);
  ctx.find = (name) => (name === "chrome" ? a : null);
  ctx.open = () => {};
  await assert.rejects(run("Chrome and Paint side by side"), /Could not find/);
  assert.deepEqual(log, []);
});
test("use the last two distinct successful app opens briefly and never reopen on a vague request", async () => {
  const { layouts, add, tick, run, log, apps } = desk();
  add("chrome");
  add("paint");
  layouts.opened("chrome");
  assert.match(await run("dono ko side by side laga do"), /Which two/);
  layouts.opened("paint");
  layouts.opened("paint");
  assert.match(await run("put them side by side"), /2 windows/);
  delete apps.paint;
  await assert.rejects(run("put them side by side"), /closed/);
  assert.ok(!log.some((t) => t.startsWith("open")));
  tick(61000);
  assert.match(await run("put them side by side"), /Which two/);
});
test("Mac layout retains its process and title and verifies a minimized restore", async () => {
  const before = { ...work, minimized: true };
  let current = { pid: 88, title: "Notes", rect: before };
  const item = await macLayout("Notes", async ({ box }) => {
    if (box) current.rect = box;
    return current;
  });
  const saved = await item.save();
  assert.equal(saved.minimized, true);
  await item.move({ ...work, minimized: false });
  await item.restore(saved);
  assert.deepEqual(current.rect, before);
  current.pid = 99;
  await assert.rejects(item.save(), /changed/);
  assert.equal(await macLayout("Notes", async () => null), null);
});

test("arrange windows of one app without guessing which pair or opening more windows", async () => {
  const { ctx, add, run, log } = desk();
  const list = [add("first"), add("second"), add("third")];
  ctx.group = (app) => {
    assert.equal(app, "chrome");
    return list;
  };
  assert.match(
    await run("Chrome ki dono windows ko side by side laga do"),
    /Which two/,
  );
  assert.deepEqual(log, []);
  assert.match(await run("tile Chrome windows"), /3 windows/);
  assert.deepEqual(log, ["move first", "move second", "move third"]);
  assert.equal(list[1].where.x, list[2].where.x);
  assert.ok(list[1].where.y < list[2].where.y);
});
test("Mac grouped windows bind only distinct titles in the original process", async () => {
  const group = await macLayout(
    "Notes",
    async ({ group, bound }) =>
      group
        ? [
            { title: "A", pid: 8 },
            { title: "B", pid: 8 },
          ]
        : { ...bound, rect: work },
    true,
  );
  assert.notEqual(group[0].id, group[1].id);
  assert.deepEqual(await group[1].save(), work);
});
