const test = require("node:test");
const assert = require("node:assert/strict");
const { desktopRequest } = require("../app/desktop-voice");
const { openTab } = require("../app/browser-tabs");
const { minimizeAll } = require("../app/window-control");
const { findLabel } = require("../app/controls/map");
const { filterIdleKeyState, windowsTyping } = require("../app/input-guard");
const parse = (text) => desktopRequest(text, "win32");

test("common complete new-tab and minimize-all requests in Hindi, English and Hinglish", () => {
  for (const text of [
    "naya tab khol do",
    "नया टैब खोल दो",
    "open a new tab",
    "Chrome mein ek naya tab kholo",
    "क्रोम में एक नया टैब खोलो",
    "bhai, new tab open karo",
    "click on the new tab button",
  ])
    assert.equal(parse(text)?.kind, "new_tab", text);
  assert.equal(parse("open a new tab in Edge").browser, "edge");
  for (const text of [
    "minimize all windows",
    "show desktop",
    "sab minimize karo",
    "window mein jitni bhi saari screen khuli hui hai, usko minimize kar de",
    "jitni bhi windows khuli hain sabko minimize kar do",
    "सारी विंडो मिनिमाइज कर दो",
    "विंडोज में जितनी भी सारी स्क्रीन खुली हुई है उसको मिनिमाइज कर दे",
    "saari windows ko minimize kar do",
  ])
    assert.equal(parse(text)?.kind, "minimize_all", text);
});

test("one window, dictation, negation and chained requests do not expand into global actions", () => {
  for (const text of [
    "minimize Chrome",
    "minimize",
    "window minimize karo",
    "Quickly minimize all except Slack",
    "don't minimize all windows",
    "naya tab mat kholna",
    "write open a new tab",
    "type minimize all windows",
    "naya tab khol do aur search karo",
    "open a new tab and close the other ones",
    "minimize all Chrome windows",
    "sab windows minimize mat karo",
    "close the tab",
  ])
    assert.equal(parse(text), undefined, text);
});

const start = {
  window: "abc",
  newTab: [225, 23],
  tabs: [{ id: "a", selected: true }],
};
const opened = {
  window: "abc",
  tabs: [{ id: "a" }, { id: "b", selected: true }],
};
function browser(views) {
  const log = [];
  let index = 0;
  return {
    log,
    run: () =>
      openTab({
        reader: {
          read: async () => views[Math.min(index++, views.length - 1)],
        },
        check: async () => {},
        move: (p) => log.push(["move", ...p]),
        click: (p) => log.push(["click", ...p]),
        delay: async () => {},
      }),
  };
}
test("re-read a moving plus, then count exactly one new selected tab", async () => {
  const shifted = { ...start, newTab: [310, 25] };
  const b = browser([start, shifted, shifted, null, shifted, opened]);
  assert.equal(await b.run(), "New tab opened");
  assert.deepEqual(b.log, [
    ["move", 225, 23],
    ["move", 310, 25],
    ["click", 310, 25],
  ]);
});
test("never click if browser, tab identity or button changed before dispatch", async () => {
  for (const probe of [
    null,
    { ...start, window: "other" },
    { ...start, tabs: [{ id: "b" }] },
    { ...start, newTab: null },
  ]) {
    const b = browser([start, probe]);
    await assert.rejects(b.run(), /changed/);
    assert.deepEqual(b.log, [["move", 225, 23]]);
  }
});
test("unconfirmed click, same tab count or different foreground window cannot report success or repeat", async () => {
  for (const final of [
    start,
    null,
    { ...opened, window: "other" },
    { ...opened, tabs: [...start.tabs, { id: "b" }] },
    { ...opened, tabs: [{ id: "new", selected: true }] },
  ]) {
    const b = browser([start, start, final]);
    await assert.rejects(b.run(), /couldn't verify/);
    assert.equal(b.log.filter(([op]) => op === "click").length, 1);
  }
});
test("minimize verifies each window, reports partial completion and never toggles", async () => {
  const calls = [];
  const views = [1, 2, 3].map((id) => ({
    id,
    minimize: () => calls.push(id),
    minimized: () => id !== 3,
  }));
  const run = () =>
    minimizeAll({
      check: async () => {},
      list: () => views,
      delay: async () => {},
    });
  await assert.rejects(run(), /Minimized 2 of 3/);
  assert.deepEqual(calls, [1, 2, 3]);
  views.pop();
  assert.equal(await run(), "Minimized 2 windows");
  views.length = 0;
  assert.match(await run(), /No visible/);
  assert.deepEqual(calls, [1, 2, 3, 1, 2]);
});
test("manual takeover cancels the remaining minimize requests", async () => {
  let sent = 0;
  const views = [1, 2, 3].map((id) => ({
    id,
    minimize: () => sent++,
    minimized: () => true,
  }));
  await assert.rejects(
    minimizeAll({
      list: () => views,
      check: async () => {
        if (sent) throw Error("Cancelled");
      },
    }),
    /Cancelled/,
  );
  assert.equal(sent, 1);
});
test("our mouse event does not revive a stale key but a later physical event still stops input", () => {
  let last = 50,
    now = 3000;
  const down = new Set([65]);
  const held = filterIdleKeyState(
    (vk) => (down.has(vk) ? -32768 : 0),
    () => now - last,
    () => last,
  );
  assert.equal(windowsTyping(held), false);
  held.pointerInput(() => (last = now));
  assert.equal(windowsTyping(held), false);
  down.add(66);
  assert.ok(windowsTyping(held));
  down.delete(66);
  last = ++now;
  assert.ok(windowsTyping(held));
  down.clear();
  assert.equal(windowsTyping(held), false);
});
test("button labels with ellipses and shortcut hints must still be unique", () => {
  const save = { role: "button", name: "Save… (Ctrl+S)" };
  assert.equal(findLabel([save], { label: "save button" }), save);
  assert.equal(
    findLabel([save, { role: "button", name: "Save" }], { label: "save" }),
    null,
  );
  assert.equal(
    findLabel([{ role: "button", name: "Save as" }], { label: "save" }),
    null,
  );
});
