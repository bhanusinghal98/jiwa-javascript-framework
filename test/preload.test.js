const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const vm = require("node:vm");

// Exercise the actual preload scripts with a recording IPC transport.
function load(file, electron, document) {
  const filename = join(__dirname, "../app", file);
  vm.runInNewContext(
    readFileSync(filename, "utf8"),
    {
      document,
      require(name) {
        assert.equal(name, "electron");
        return electron;
      },
    },
    { filename },
  );
}

function bar() {
  const exposed = {};
  const calls = [];
  const ipcRenderer = {
    on: (...args) => calls.push(["on", ...args]),
    send: (...args) => calls.push(["send", ...args]),
    invoke: (...args) => calls.push(["invoke", ...args]),
  };
  load("preload.js", {
    ipcRenderer,
    contextBridge: {
      exposeInMainWorld: (key, value) => (exposed[key] = value),
    },
  });
  assert.deepEqual(Object.keys(exposed), ["sky"]);
  assert.deepEqual(Object.keys(exposed.sky).sort(), ["invoke", "on", "send"]);
  return { sky: exposed.sky, calls };
}

test("the bar cannot impersonate the approval panel or change IPC direction", () => {
  const { sky, calls } = bar();
  for (const channel of [
    "opensky:review",
    "opensky:painted",
    "proposal",
    "binding",
    "unknown",
  ]) {
    sky.send(channel, true);
    sky.invoke(channel, true);
    sky.on(channel, () => {});
  }
  sky.send("save", {});
  sky.invoke("command", "label sample");
  sky.on("stop", () => {});
  assert.deepEqual(calls, []);

  sky.send("stop");
  sky.invoke("settings");
  assert.deepEqual(calls, [
    ["send", "stop"],
    ["invoke", "settings"],
  ]);
});

test("the bar receives UI data without the privileged Electron event", () => {
  const { sky, calls } = bar();
  let received;
  sky.on("ui", (...args) => (received = args));
  const [[method, channel, dispatch]] = calls;
  assert.deepEqual([method, channel], ["on", "ui"]);
  dispatch({ sender: {} }, "status", "Ready");
  assert.deepEqual(received, ["status", "Ready"]);
});

function review(decode, tall = 0) {
  const sent = [];
  const handlers = {};
  const elements = { preview: { decode, naturalWidth: 240 } };
  load(
    "controls/review-preload.js",
    {
      ipcRenderer: {
        on: () => {},
        once: (name, handler) => (handlers[name] = handler),
        send: (...args) => sent.push(args),
      },
    },
    {
      documentElement: { classList: { add() {} } },
      getElementById: (id) =>
        (elements[id] ??= Object.assign(elements[id] ?? {}, {
          setAttribute() {},
          scrollHeight: id === "details" ? tall : 0,
          clientHeight: 0,
          scrollTop: 0,
        })),
      querySelector: () => ({ getBoundingClientRect: () => ({ height: 180 }) }),
    },
  );
  const ready = handlers.proposal(
    {},
    {
      picture: "sample",
      details: "<b>sample</b>",
    },
  );
  return { sent, elements, ready };
}

test("a broken preview cancels the action without enabling approval", async () => {
  const { sent, elements, ready } = review(async () => {
    throw Error("unreadable sample");
  });
  await ready;
  assert.deepEqual(sent, [["opensky:review", false]]);
  assert.equal(elements.allow.onclick, undefined);
});

test("approval waits for the preview and ignores synthetic clicks", async () => {
  const { promise, resolve } = Promise.withResolvers();
  const { sent, elements, ready } = review(() => promise);
  assert.deepEqual(sent, []);
  assert.equal(elements.allow.onclick, undefined);
  resolve();
  await ready;
  assert.equal(elements.details.textContent, "<b>sample</b>");
  elements.allow.onclick({ isTrusted: false });
  assert.deepEqual(sent, [["opensky:painted", 180], ["opensky:read"]]);
  elements.allow.onclick({ isTrusted: true });
  assert.deepEqual(sent.at(-1), ["opensky:review", true]);
});

test("long text has to be read to its end before Allow works", async () => {
  const { sent, elements, ready } = review(async () => {}, 900);
  await ready;
  assert.notEqual(elements.allow.disabled, false);
  assert(!sent.some(([name]) => name === "opensky:read"));
  elements.details.scrollTop = 900;
  elements.details.onscroll();
  assert.equal(elements.allow.disabled, false);
  assert.deepEqual(sent.at(-1), ["opensky:read"]);
});
