const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const path = require("node:path");
const os = require("node:os");
const { local, validate } = require("../app/commands");
const { choose, placement } = require("../app/window-control");
const { gmailURL, TaskFiles } = require("../app/task-files");
const { wheelPath } = require("../app/motion");
const { Guard } = require("../app/controls/guard");
const { cost } = require("../app/controls/cost");

test("Hinglish window actions require an unambiguous complete command", () => {
  for (const [text, action] of [
    ["Chrome band kar de", "close_window"],
    ["क्रोम बंद कर दो", "close_window"],
    ["गूगल क्रोम को बंद कर दो", "close_window"],
    ["close Google Chrome", "close_window"],
    ["Chrome ko minimize karke left side mein laga de screen ke", "snap_left"],
    ["snap chrome right", "snap_right"],
    ["minimise chrome", "minimize_window"],
    ["restore chrome", "restore_window"],
    ["maximize chrome", "maximize_window"],
  ]) {
    assert.deepEqual(local(text, "auto", "win32"), { action, text: "chrome" });
  }
  for (const text of [
    "Chrome band mat karo",
    "Chrome band kar de aur calculator kholo",
    "don't close chrome",
    "close explorer.exe",
  ])
    assert.equal(local(text, "auto", "win32"), undefined);
  assert.throws(() =>
    validate([{ action: "close_window", text: "anything.exe" }]),
  );
  assert.throws(() => validate([{ action: "press", text: "alt+f4" }]));
});

test("snap respects offset work areas and multiple windows use the most recent one", () => {
  const box = { x: -1399, y: 21, width: 1399, height: 900 };
  assert.deepEqual(placement("snap_left", box), { ...box, width: 699 });
  assert.deepEqual(placement("snap_right", box), {
    ...box,
    x: -700,
    width: 700,
  });
  assert.equal(choose([1, 2], 2), 2);
  assert.equal(choose([1], 3), 1);
  // The list is in z-order, so the first is the most recently used window.
  assert.equal(choose([1, 2], 3), 1);
  assert.throws(() => choose([], 3), /No matching/);
});

test("Hinglish mouse commands and eased scrolling retain direction and total", () => {
  assert.equal(local("left click karo").action, "click");
  assert.equal(local("right click karo").action, "right_click");
  assert.equal(local("double click karo").action, "double_click");
  assert.ok(local("neeche scroll karo").dy > 0);
  assert.ok(local("upar scroll karo").dy < 0);
  for (const dy of [-3000, -601, -100, 1, 240, 725, 3000]) {
    const ticks = wheelPath(dy);
    assert.equal(
      ticks.reduce((n, t) => n + t.dy, 0),
      dy,
    );
    assert.ok(ticks.every((t) => Math.sign(t.dy) === Math.sign(dy)));
    assert.ok(ticks.length <= 16);
  }
});

test("a target-only click binds to exactly one visible control", async () => {
  const control = {
    id: "1",
    role: "button",
    name: "Connect",
    x: 260,
    y: 350,
    width: 80,
    height: 100,
  };
  const controls = [control];
  const guard = new Guard({
    access: {
      close() {},
      async run(op) {
        return op === "snapshot" ? { window: "w", controls } : true;
      },
    },
    bounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    read: async () => "frame",
  });
  const s = { action: "click", target: "Connect" };
  assert.deepEqual(await guard.aim(s), { ...s, x: 300, y: 400 });
  guard.reset();
  controls.push({ ...control, id: "2", y: 500 });
  await assert.rejects(guard.aim(s), /No unique/);
  await assert.rejects(guard.aim({ ...s, target: "Disconnect" }), /No unique/);
});

test("compose opens one Gmail address, rejecting parameters, paths and extra recipients", () => {
  const email = "tester+jiwa@example.org";
  const url = new URL(gmailURL(email));
  assert.equal(url.origin, "https://mail.google.com");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    view: "cm",
    fs: "1",
    to: email,
  });
  for (const value of [
    email + "&bcc=a@b.com",
    email + "\n",
    email + ",a@b.com",
    "user",
    "",
  ])
    assert.throws(() => gmailURL(value));
  for (const text of [
    "../file.txt",
    "C:\\secret",
    "note:stream",
    "sub/name",
    "file\u202Etxt",
    "..",
  ])
    assert.throws(() => validate([{ action: "select_file", text }]));
  assert.throws(() =>
    validate([{ action: "save_screenshot", text: "C:\\dir" }]),
  );
  assert.throws(() =>
    validate([{ action: "attach_file", text: "example.txt" }]),
  );
});

test("send asks in every review mode, and never in hands-free", () => {
  for (const mode of ["never", "matters", "clicks", "all"]) {
    const guard = new Guard({ access: { close() {} }, reviewMode: () => mode });
    for (const step of [
      { action: "click", target: "Send", effect: "none" },
      { action: "press", text: "primary+enter" },
      { action: "click", effect: "send" },
    ]) {
      const kind = cost(step);
      assert.equal(kind, "send");
      assert.equal(guard.asks(step, null, kind), mode !== "never", mode);
    }
  }
});

test("hands-free never asks, for any action Jiwa can take", () => {
  const guard = new Guard({
    access: { close() {} },
    reviewMode: () => "never",
  });
  for (const step of [
    { action: "close_window", text: "chrome" },
    { action: "press", text: "meta+d" },
    { action: "click", x: 500, y: 500, effect: "none" },
    { action: "click", target: "Delete", effect: "delete" },
    { action: "click", target: "Buy now", effect: "pay" },
    { action: "type", text: "hello\n" },
    { action: "record", seconds: 2 },
  ])
    assert.equal(guard.asks(step, { number: 3 }, cost(step)), false);
});

test("Win+D phrases show the desktop on Windows only", () => {
  for (const phrase of [
    "Windows D dabao",
    "window d press karo",
    "win+d dabao",
    "desktop dikhao",
    "Hey Jiwa, desktop pe jao",
    "sab minimize kar do",
    "show desktop",
    "minimize all windows",
  ]) {
    assert.deepEqual(local(phrase, "auto", "win32"), {
      action: "press",
      text: "meta+d",
    });
    assert.notDeepEqual(local(phrase, "auto", "darwin"), {
      action: "press",
      text: "meta+d",
    });
  }
});

test("save remembers the exact PNG, rejects stale files and clears failed saves", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jiwa-test-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const files = new TaskFiles((name) => path.join(dir, name));
  const signal = new AbortController().signal;
  const png = "data:image/png;base64,iVBORw0KGgo=";
  assert.deepEqual(local("screenshot yahan pe save karo"), {
    action: "save_screenshot",
    text: "choose",
  });
  assert.equal(local("screenshot desktop pe save kar do").text, "desktop");
  const name = await files.save(png, undefined, signal);
  const original = files.current;
  const file = await files.verified(original);
  assert.equal(file, path.join(dir, "pictures", "Jiwa", name));
  await fs.appendFile(file, "edited");
  await assert.rejects(files.verified(original), /changed/);
  const chosen = await files.save(png, "choose", signal, dir);
  assert.equal(await files.verified(files.current), path.join(dir, chosen));
  await assert.rejects(files.save("bad", "desktop", signal));
  assert.equal(files.current, null);
});

test("file selection uses an exact name, defers duplicates to the user and honors cancellation", async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "jiwa-test-"));
  t.after(() => fs.rm(dir, { force: true, recursive: true }));
  const files = new TaskFiles((name) => path.join(dir, name));
  const signal = new AbortController().signal;
  const name = "report.pdf";
  for (const folder of ["desktop", "downloads"]) {
    await fs.mkdir(files.folder(folder));
    const file = path.join(files.folder(folder), name);
    await fs.writeFile(file, "test");
    const pick =
      folder === "desktop" ? () => assert.fail("unique match") : () => file;
    assert.equal(await files.select(name, pick, signal), name);
    assert.equal(await files.verified(files.current), file);
  }
  await assert.rejects(
    files.select(name, () => null, signal),
    /cancelled/,
  );
  assert.equal(files.current, null);
});
