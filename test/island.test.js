const test = require("node:test");
const assert = require("node:assert/strict");
const {
  Island,
  findNotch,
  islandLayout,
  nextMode,
  noteFor,
  islandView,
  spaceAction,
  clip,
  levelOf,
  haptic,
} = require("../app/island");

// A 13-inch MacBook Air as macOS reports it: the notch spans 646 to 825.
const air = { bounds: { x: 0, y: 0, width: 1470, height: 956 } };
const airNotch = {
  x: 0,
  width: 1470,
  height: 956,
  notch: { left: 646, width: 179, height: 32 },
};

test("the island sits on the notch, from the top edge", () => {
  const place = findNotch([air], [airNotch]);
  assert.equal(place.display, air);
  const { x, y, width } = place.bounds;
  assert.equal(y, 0);
  assert.equal(x + place.sizes["notch-x"], 646);
  assert.equal(place.sizes["notch-w"], 179);
  assert.equal(place.sizes["notch-h"], 32);
  // Slim on the right, where the menu bar's icons start.
  assert.ok(x + width - (646 + 179) <= 64);
});

test("a question drops from the island, centered under the notch", () => {
  const island = new Island({});
  assert.equal(island.anchor(), null);
  island.place = findNotch([air], [airNotch]);
  const { center, top, display } = island.anchor();
  assert.equal(center, 646 + 179 / 2);
  // Clear of the island, which is as tall as the notch while it asks.
  assert.ok(top > 32 && top < 44);
  assert.equal(display, air);
});

test("a Mac without a notch keeps the floating bar", () => {
  // An M1 MacBook Air or an external display: macOS reports no notch.
  assert.equal(findNotch([air], []), null);
  assert.equal(islandLayout(air, null), null);
  assert.equal(islandLayout(air, { left: 700, width: 0, height: 0 }), null);
});

test("the notch is found on its own display among several", () => {
  const monitor = { bounds: { x: -1920, y: -200, width: 1920, height: 1080 } };
  const place = findNotch([monitor, air], [airNotch]);
  assert.equal(place.display, air);
  // A display of another size never borrows the notch.
  assert.equal(findNotch([monitor], [airNotch]), null);
});

test("what Jiwa heard stays up while it thinks", () => {
  let mode = nextMode(null, "listen");
  assert.equal(mode.label, "Starting");
  mode = nextMode(mode, "status", "Connecting to Gemini Live");
  assert.equal(mode.label, "Connecting");
  mode = nextMode(mode, "busy", false);
  assert.deepEqual(mode, { tone: "listen", label: "Listening", detail: "" });
  mode = nextMode(mode, "partial", "YouTube kholo");
  assert.equal(mode.detail, "YouTube kholo");
  mode = nextMode(mode, "busy", true);
  assert.deepEqual(mode, {
    tone: "work",
    label: "Thinking",
    detail: "YouTube kholo",
  });
  mode = nextMode(mode, "status", "Clicking “Search”");
  assert.equal(mode.label, "Working");
  assert.equal(mode.detail, "Clicking “Search”");
  assert.equal(nextMode(mode, "reset"), null);
  // Something that isn't text changes nothing.
  assert.equal(nextMode(mode, "partial", { text: 1 }), mode);
});

test("how a request ended is told, longer when it needs reading", () => {
  assert.deepEqual(noteFor({ kind: "done", text: "Opened YouTube" }), {
    tone: "done",
    label: "Done",
    detail: "Opened YouTube",
    wait: 3500,
  });
  const notice = noteFor({
    kind: "notice",
    notice: { title: "Voice couldn’t start", text: "Allow the microphone" },
  });
  assert.equal(notice.label, "Voice couldn’t start");
  assert.equal(notice.detail, "Allow the microphone");
  assert.ok(notice.wait > 3500);
  assert.equal(noteFor({ kind: "paused" }).tone, "warn");
  assert.equal(noteFor({ kind: "notice", notice: { title: 5 } }).label, "Jiwa");
});

test("the island shows only while Jiwa is doing something", () => {
  const mode = { tone: "listen", label: "Listening", detail: "" };
  assert.equal(islandView({ mode, active: true, starting: 0 }, 10), mode);
  assert.equal(islandView({ mode, active: false, starting: 0 }, 10), null);
  // Just after double Space, before the voice connects.
  assert.equal(islandView({ mode, active: false, starting: 50 }, 10), mode);
  const note = { view: { tone: "done", label: "Done" }, until: 20 };
  assert.equal(islandView({ mode: null, note, active: false }, 10), note.view);
  assert.equal(islandView({ mode: null, note, active: false }, 30), null);
  // A question waiting for an answer comes first.
  assert.equal(
    islandView({ review: true, note, mode, active: true }, 10).label,
    "Needs you",
  );
});

test("the island and the floating bar never show together", () => {
  const mode = { tone: "listen", label: "Listening", detail: "" };
  const note = { view: { tone: "done", label: "Done" }, until: 20 };
  for (const state of [
    { mode, active: true },
    { mode: null, note },
    { review: true, mode, active: true },
  ])
    assert.equal(islandView({ ...state, bar: true }, 10), null);
});

test("double Space on a Mac with a notch listens from the island", () => {
  const notch = { island: true, islandShown: false };
  assert.equal(spaceAction({ ...notch, running: false }), "island");
  // The bar left open earlier steps aside; it doesn't eat the double Space.
  assert.equal(
    spaceAction({ ...notch, running: false, barVisible: true }),
    "island",
  );
  // “Done” still showing is no reason to stop: the next request starts.
  assert.equal(
    spaceAction({ ...notch, running: false, islandShown: true }),
    "island",
  );
  assert.equal(spaceAction({ ...notch, running: true }), "stop");
});

test("double Space without a notch opens the bar, and closes it again", () => {
  const bar = { island: false, running: false, islandShown: false };
  assert.equal(spaceAction({ ...bar, barVisible: false }), "bar");
  assert.equal(spaceAction({ ...bar, barVisible: true }), "stop");
  assert.equal(spaceAction({ ...bar, running: true }), "stop");
});

test("the island folds away while the bar is up, and comes back", () => {
  let bar = false;
  let visible = false;
  const views = [];
  const island = new Island({
    active: () => true,
    reviewing: () => false,
    barVisible: () => bar,
    close() {},
    open() {},
  });
  Object.assign(island, {
    place: { sizes: {} },
    ready: true,
    win: {
      isDestroyed: () => false,
      isVisible: () => visible,
      showInactive: () => (visible = true),
      hide: () => (visible = false),
      setIgnoreMouseEvents() {},
      webContents: {
        send: (channel, view) => channel === "island:view" && views.push(view),
      },
    },
  });
  island.ui("listen");
  assert.equal(views.at(-1).label, "Starting");
  assert.ok(island.running);
  bar = true;
  island.render();
  assert.equal(views.at(-1), null);
  assert.equal(island.shown, false);
  // How it ended shows in the bar, so the island won't replay it later.
  island.ui("end", { kind: "done", text: "Opened YouTube" });
  assert.equal(island.note, null);
  bar = false;
  island.render();
  assert.equal(views.at(-1).label, "Starting");
  island.ui("reset");
  island.hide();
  clearTimeout(island.hiding);
});

test("long text keeps its latest words", () => {
  assert.equal(clip("  Chrome   kholo  "), "Chrome kholo");
  const long = "word ".repeat(40) + "the end";
  const out = clip(long, 30);
  assert.equal(out.length <= 30, true);
  assert.ok(out.startsWith("…"));
  assert.ok(out.endsWith("the end"));
});

test("the microphone level follows the loudness of the audio", () => {
  const block = (amplitude) => {
    const bytes = Buffer.alloc(640);
    for (let i = 0; i < 320; i++)
      bytes.writeInt16LE(Math.round(Math.sin(i / 3) * amplitude), i * 2);
    return bytes;
  };
  assert.equal(levelOf(block(0)), 0);
  const quiet = levelOf(block(300));
  const loud = levelOf(block(12000));
  assert.ok(quiet < loud);
  assert.ok(loud <= 1);
  // A block cut out of a larger buffer reads only its own bytes.
  const big = Buffer.concat([block(30000), block(0)]);
  assert.equal(levelOf(big.subarray(640)), 0);
  assert.equal(levelOf(new ArrayBuffer(0)), 0);
});

test("muted, the island says so while listening and marks the rest", () => {
  const listening = { tone: "listen", label: "Listening", detail: "" };
  const working = { tone: "work", label: "Working", detail: "Opening Chrome" };
  const at = { active: true, starting: 0 };
  assert.deepEqual(islandView({ ...at, mode: listening, muted: true }, 0), {
    tone: "muted",
    label: "Muted",
    detail: "",
    muted: true,
  });
  assert.deepEqual(islandView({ ...at, mode: working, muted: true }, 0), {
    ...working,
    muted: true,
  });
  assert.equal(islandView({ ...at, mode: listening }, 0), listening);
  // Folded away when nothing runs, muted or not.
  assert.equal(
    islandView({ active: false, starting: 0, mode: listening, muted: true }, 0),
    null,
  );
});

test("mute ends with the session", () => {
  const views = [];
  const island = new Island({
    active: () => true,
    reviewing: () => false,
    barVisible: () => false,
  });
  Object.assign(island, {
    place: { sizes: {} },
    ready: true,
    win: {
      isDestroyed: () => false,
      isVisible: () => true,
      showInactive() {},
      hide() {},
      setIgnoreMouseEvents() {},
      webContents: {
        send: (channel, view) => channel === "island:view" && views.push(view),
      },
    },
  });
  island.ui("listening");
  island.ui("muted", true);
  assert.equal(views.at(-1).label, "Muted");
  assert.equal(views.at(-1).muted, true);
  island.ui("muted", false);
  assert.equal(views.at(-1).label, "Listening");
  island.ui("muted", true);
  island.ui("reset");
  assert.equal(island.muted, false);
  island.hide();
  clearTimeout(island.hiding);
  clearTimeout(island.timer);
});

test("the haptic tap never throws", () => {
  assert.equal(typeof haptic(), "boolean");
});
