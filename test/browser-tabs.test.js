const test = require("node:test");
const assert = require("node:assert/strict");
const { local, validate } = require("../app/commands");
const {
  closeTabs,
  targets,
  browserName,
  moveTabPointer,
} = require("../app/browser-tabs");

test("English, Hindi and Hinglish requests distinguish tabs from windows", () => {
  for (const [phrase, text] of [
    ["close this tab", "current"],
    ["ye tab band kar de", "current"],
    ["इस टैब को बंद कर दो", "current"],
    ["baaki sab tabs band kar do", "others"],
    ["close all other tabs", "others"],
    ["सारे टैब बंद करो", "all"],
    ["close 3 tabs", "count:3"],
    ["तीन टैब बंद कर दो", "count:3"],
    ["youtube wala tab band kar do", "title:youtube"],
    ["close tab number 3", "index:3"],
    ["close the second tab", "index:2"],
    ["close tabs to the right", "right"],
    ["close the last tab", "last"],
  ]) {
    for (const platform of ["win32", "darwin"])
      assert.deepEqual(
        local(phrase, "auto", platform),
        { action: "close_tab", text },
        phrase,
      );
  }
  assert.equal(
    local("chrome band kar do", "auto", "win32").action,
    "close_window",
  );
  assert.equal(
    local("chrome ke sabhi tabs band kar do", "auto", "win32").browser,
    "chrome",
  );
  for (const phrase of [
    "type close this tab",
    "don't close tabs",
    "tab mat band karo",
    "close tab and open gmail",
    "close all tabs except Gmail",
  ])
    assert.notEqual(local(phrase, "auto", "win32")?.action, "close_tab");
  assert.equal(browserName("chrome.exe"), "chrome");
  assert.deepEqual(local("close all Chrome tabs", "auto", "win32"), {
    action: "close_tab",
    text: "all",
    browser: "chrome",
  });
  assert.equal(browserName("com.google.Chrome"), "chrome");
  assert.equal(browserName("notepad.exe"), undefined);
});

test("close chords never enable arbitrary function keys", () => {
  assert.deepEqual(validate([{ action: "press", text: "Control + F4" }]), [
    { action: "close_tab", text: "current" },
  ]);
  for (const text of [
    "count:0",
    "index:-1",
    "title:",
    "all and click",
    "__proto__",
  ])
    assert.throws(() => validate([{ action: "close_tab", text }]));
  assert.throws(() => validate([{ action: "press", text: "alt+f4" }]));
});
function strip() {
  return ["Inbox", "Jiwa", "Inbox", "Docs"].map((name, id) => ({
    name,
    id: String(id),
    selected: id === 1,
    close: [10 + id * 50, 12],
    header: [id * 50, 12],
  }));
}
test("only unique titles and valid ranges can close tabs", () => {
  const tabs = strip();
  const ids = (q) => targets(tabs, q).map((t) => t.id);
  assert.deepEqual(ids("title:jiwa"), ["1"]);
  assert.deepEqual(ids("index:2"), ["1"]);
  assert.deepEqual(ids("others"), ["2", "3", "0"]);
  assert.deepEqual(ids("count:2"), ["1", "2"]);
  assert.deepEqual(ids("right"), ["3", "2"]);
  assert.deepEqual(ids("left"), ["0"]);
  for (const q of ["count:6", "index:8", "title:inbox", "title:missing"])
    assert.throws(() => ids(q));
});
function fixture() {
  const state = { window: "browser", tabs: strip() };
  const clicks = [];
  const options = {
    reader: { read: () => structuredClone(state) },
    check() {},
    move() {},
    click: ([x]) => {
      const t = state.tabs.find(
        (item) => item.close?.[0] === x || item.header[0] === x,
      );
      clicks.push(t.id);
      if (t.header[0] === x) {
        state.tabs.forEach((item) => (item.selected = item === t));
        t.close = [x + 12, 12];
      } else {
        state.tabs.splice(state.tabs.indexOf(t), 1);
        state.tabs.forEach((item, i) => (item.close = [10 + i * 50, 12]));
      }
    },
  };
  return { options, state, clicks };
}
test("closing others follows identities after the strip shifts", async () => {
  const { options, clicks, state } = fixture();
  assert.equal(await closeTabs({ text: "others" }, options), "Closed 3 tabs");
  assert.deepEqual(clicks, ["2", "3", "0"]);
  assert.equal(state.tabs[0].id, "1");
});
test("a narrow tab is selected and its X is looked up again", async () => {
  const { options, clicks, state } = fixture();
  state.tabs[3].close = null;
  await closeTabs({ text: "last" }, options);
  assert.deepEqual(clicks, ["3", "3"]);
  assert.equal(state.tabs.length, 3);
});
test("a layout change triggers a fresh move, never a stale click", async () => {
  const { options, clicks, state } = fixture();
  let moves = 0;
  options.move = () => {
    if (!moves++) state.tabs[1].close = [83, 12];
  };
  await closeTabs({ text: "current" }, options);
  assert.equal(moves, 2);
  assert.deepEqual(clicks, ["1"]);
});
test("a window switch, a blocked button or cancellation prevents input", async () => {
  const { options, clicks, state } = fixture();
  options.move = () => {
    state.window = "different";
  };
  await assert.rejects(closeTabs({ text: "current" }, options), /changed/);
  state.tabs[1].close = null;
  await assert.rejects(closeTabs({ text: "current" }, options), /visible/);
  options.check = () => {
    throw Error("Cancelled");
  };
  await assert.rejects(closeTabs({ text: "all" }, options), /Cancelled/);
  assert.deepEqual(clicks, []);
});
test("an unsaved work dialog never causes repeat input", async () => {
  const { options } = fixture();
  let clicks = 0;
  options.click = () => {
    clicks++;
  };
  await assert.rejects(closeTabs({ text: "all" }, options), /not repeated/);
  assert.equal(clicks, 1);
});
test("fast movement takes at most seven frames and ends on the button", async () => {
  const points = [];
  const end = { x: 1532, y: 13 };
  await moveTabPointer(
    { x: 10, y: 950 },
    end,
    () => {},
    (p) => points.push(p),
  );
  assert.equal(points.length, 7);
  assert.deepEqual(points.at(-1), end);
});
