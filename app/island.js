// On a MacBook with a notch, Jiwa grows out of the notch while it listens or
// works, the way an iPhone's Dynamic Island does: what it heard or is doing,
// the voice moving, and a small × that stops everything. A Mac without a
// notch keeps the floating bar.
const path = require("node:path");

// In points. The island is as tall as the notch. Its left side, with what
// Jiwa is doing, fits its words up to LEFT. The right side holds the voice
// moving and ×, no wider than RIGHT, so most of the menu bar's icons beside
// the notch stay in sight. The row under the notch holds what Jiwa heard or
// is doing.
const LEFT = 150;
const RIGHT = 58;
const ROW = 26;
// Room around the island for its outline.
const EDGE = 4;
// Between the island and a question that drops from it.
const GAP = 6;

// Jiwa asks macOS directly: Electron knows neither where the notch is nor
// which app is in front.
let runtime;
function objc() {
  if (runtime) return runtime;
  const ffi = require("koffi");
  const lib = ffi.load("/usr/lib/libobjc.A.dylib");
  const send = (result, ...args) =>
    lib.func("objc_msgSend", result, ["void *", "void *", ...args]);
  const Box = ffi.struct("JiwaNotchBox", {
    a: "double",
    b: "double",
    c: "double",
    d: "double",
  });
  const named = lib.func("void *objc_getClass(const char *)");
  const sel = lib.func("void *sel_registerName(const char *)");
  return (runtime = {
    named,
    sel,
    object: send("void *"),
    count: send("uint64"),
    number: send("int"),
    item: send("void *", "uint64"),
    withPid: send("void *", "int"),
    answers: send("bool", "void *"),
    activate: send("bool", "uint64"),
    perform: send("void", "int64", "uint64"),
    box: send(Box),
  });
}
// A light tap from the trackpad when Jiwa starts, stops, mutes or unmutes.
// macOS plays it only while a finger rests on a Force Touch trackpad.
function haptic() {
  if (process.platform !== "darwin") return false;
  try {
    const { named, sel, object, perform } = objc();
    const performer = object(
      named("NSHapticFeedbackManager"),
      sel("defaultPerformer"),
    );
    if (!performer) return false;
    // The generic pattern, now.
    perform(performer, sel("performFeedbackPattern:performanceTime:"), 0, 1);
    return true;
  } catch {
    return false;
  }
}
function workspace() {
  const { named, sel, object } = objc();
  return object(named("NSWorkspace"), sel("sharedWorkspace"));
}
// Each screen's notch: the screen's frame to find it among Electron's
// displays, the notch's left edge on that screen and its size.
function readNotches() {
  if (process.platform !== "darwin") return [];
  try {
    const { named, sel, object, count, item, answers, box } = objc();
    const screens = object(named("NSScreen"), sel("screens"));
    const found = [];
    for (let i = 0; i < Number(count(screens, sel("count"))); i++) {
      const screen = item(screens, sel("objectAtIndex:"), i);
      // Before macOS 12 there is no notch to ask about.
      if (!answers(screen, sel("respondsToSelector:"), sel("safeAreaInsets")))
        continue;
      const frame = box(screen, sel("frame"));
      const top = box(screen, sel("safeAreaInsets")).a;
      if (!(top > 0)) continue;
      const left = box(screen, sel("auxiliaryTopLeftArea")).c;
      const right = box(screen, sel("auxiliaryTopRightArea")).c;
      found.push({
        x: frame.a,
        width: frame.c,
        height: frame.d,
        notch: { left, width: frame.c - left - right, height: top },
      });
    }
    return found;
  } catch {
    return [];
  }
}
// The process of the app in front, or 0.
function frontApp() {
  if (process.platform !== "darwin") return 0;
  try {
    const { sel, object, number } = objc();
    const app = object(workspace(), sel("frontmostApplication"));
    return app ? number(app, sel("processIdentifier")) : 0;
  } catch {
    return 0;
  }
}
// A click on the island makes Jiwa the active app, even though the island
// never takes focus. Hand the front back to the app that had it.
function giveFront(pid) {
  if (!pid || pid === process.pid || frontApp() !== process.pid) return false;
  try {
    const { named, sel, withPid, activate } = objc();
    const app = withPid(
      named("NSRunningApplication"),
      sel("runningApplicationWithProcessIdentifier:"),
      pid,
    );
    // Ignoring other apps is a no-op from macOS 14; Jiwa is active anyway.
    return !!app && activate(app, sel("activateWithOptions:"), 2);
  } catch {
    return false;
  }
}

// The display that has a notch, and where the island's window goes on it.
function findNotch(displays, notches) {
  for (const display of displays) {
    const { x, width, height } = display.bounds;
    const match = notches.find(
      (n) => n.x === x && n.width === width && n.height === height,
    );
    const layout = match && islandLayout(display, match.notch);
    if (layout) return { display, ...layout };
  }
  return null;
}
function islandLayout(display, notch) {
  if (!notch || !(notch.width > 0) || !(notch.height > 0)) return null;
  const { bounds } = display;
  const left = bounds.x + notch.left;
  const x = Math.round(left - LEFT - EDGE);
  return {
    bounds: {
      x,
      y: bounds.y,
      width: Math.round(LEFT + notch.width + RIGHT + 2 * EDGE),
      height: Math.round(notch.height + ROW + EDGE),
    },
    sizes: {
      // Where the notch starts inside the window.
      "notch-x": left - x,
      "notch-w": notch.width,
      "notch-h": notch.height,
      "left-max": LEFT,
      right: RIGHT,
      row: ROW,
    },
  };
}

// What the island says after each thing the bar is told.
function nextMode(mode, name, data) {
  const text = typeof data === "string" ? data : null;
  switch (name) {
    case "listen":
      return { tone: "work", label: "Starting", detail: "" };
    case "listening":
      return { tone: "listen", label: "Listening", detail: "" };
    case "heard":
    case "partial":
      return text === null
        ? mode
        : { tone: "listen", label: "Listening", detail: text };
    case "answering":
      return text === null
        ? mode
        : { tone: "reply", label: "Jiwa", detail: text };
    case "status":
      return text === null
        ? mode
        : {
            tone: "work",
            label: /^connect/i.test(text) ? "Connecting" : "Working",
            detail: text,
          };
    case "busy":
      if (!data) return { tone: "listen", label: "Listening", detail: "" };
      // What it heard stays up while it thinks about it.
      if (!mode || mode.tone === "listen")
        return { tone: "work", label: "Thinking", detail: mode?.detail || "" };
      return mode;
    case "reset":
      return null;
  }
  return mode;
}
// How a request ended stays up for a moment, longer when it needs reading.
function noteFor(end) {
  if (end?.kind === "notice") {
    const { title, text } = end.notice || {};
    return {
      tone: "warn",
      label: typeof title === "string" && title ? title : "Jiwa",
      detail: typeof text === "string" ? text : "",
      wait: 8000,
    };
  }
  const detail = typeof end?.text === "string" ? end.text : "";
  const [tone, label, wait] = {
    done: ["done", "Done", 3500],
    reply: ["reply", "Jiwa", 6000],
    paused: ["warn", "Paused", 8000],
    missed: ["warn", "Try again", 4000],
  }[end?.kind] || ["reply", "Jiwa", 5000];
  return { tone, label, detail, wait };
}
// What the island shows, or null to fold it away. The island and the
// floating bar never show together: while the bar is up, it shows all this.
// Muted, it says so while it would listen, and shows the crossed-out
// microphone while it works or answers.
function islandView({ review, note, mode, active, starting, bar, muted }, now) {
  if (bar) return null;
  // The question itself drops from the island, just below.
  if (review) return { tone: "warn", label: "Needs you", detail: "", muted };
  if (note && now < note.until) return note.view;
  if (!mode || !(active || now < starting)) return null;
  if (!muted) return mode;
  if (mode.tone === "listen")
    return { tone: "muted", label: "Muted", detail: "", muted };
  return { ...mode, muted };
}
// What two quick Spaces do. With a notch Jiwa listens from the island and the
// floating bar stays away; double Space again stops it. Without one, the bar
// opens and listens, and double Space again closes it.
function spaceAction({ island, running, barVisible, islandShown }) {
  if (island) return running ? "stop" : "island";
  return barVisible || running || islandShown ? "stop" : "bar";
}
// The latest words fit on one line.
function clip(text, max = 90) {
  const flat = String(text || "")
    .replace(/\s+/g, " ")
    .trim();
  return flat.length > max ? "…" + flat.slice(-(max - 1)).trimStart() : flat;
}
// Speech sits between about -50 and -15 dB. 16-bit samples, little-endian.
function levelOf(bytes) {
  const view = ArrayBuffer.isView(bytes) ? bytes : new Uint8Array(bytes);
  const count = view.byteLength >> 1;
  if (!count) return 0;
  const data = new DataView(view.buffer, view.byteOffset, count * 2);
  let power = 0;
  for (let i = 0; i < count; i++) {
    const sample = data.getInt16(i * 2, true);
    power += sample * sample;
  }
  const db = 10 * Math.log10(power / count / 2 ** 30 + 1e-9);
  return Math.max(0, Math.min(1, (db + 52) / 36));
}

class Island {
  // active: Jiwa is listening, working or asking. barVisible: the floating
  // bar is up, or hidden only for a moment to click under it; the island
  // steps aside meanwhile.
  constructor({ active, reviewing, barVisible, close, open, tr = (s) => s }) {
    Object.assign(this, { active, reviewing, barVisible, close, open, tr });
    this.mode = this.note = this.current = this.place = null;
    this.starting = 0;
    this.blocks = 0;
  }
  // False on a Mac without a notch, or with the lid closed.
  get available() {
    return !!this.place;
  }
  get shown() {
    return !!this.current;
  }
  // Where a question drops from the island: under the notch, centered on it.
  anchor() {
    if (!this.place) return null;
    const { display, bounds, sizes } = this.place;
    return {
      display,
      center: bounds.x + sizes["notch-x"] + sizes["notch-w"] / 2,
      top: bounds.y + sizes["notch-h"] + GAP,
    };
  }
  // Listening, working or asking, or still connecting to begin.
  get running() {
    return !!this.active() || (!!this.mode && this.starting > Date.now());
  }
  start() {
    const { BrowserWindow, screen, ipcMain } = require("electron");
    this.screen = screen;
    this.locate();
    const win = (this.win = new BrowserWindow({
      ...(this.place?.bounds || { width: 1, height: 1 }),
      show: false,
      frame: false,
      transparent: true,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      focusable: false,
      alwaysOnTop: true,
      skipTaskbar: true,
      hasShadow: false,
      acceptFirstMouse: true,
      enableLargerThanScreen: true,
      type: "panel",
      webPreferences: {
        preload: path.join(__dirname, "island-preload.js"),
        backgroundThrottling: false,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    }));
    // Above the menu bar, on every desktop and over full-screen apps.
    win.setAlwaysOnTop(true, "screen-saver");
    win.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: true,
    });
    win.setIgnoreMouseEvents(true, { forward: true });
    // Never in the pictures Jiwa takes of the screen.
    win.setContentProtection(true);
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (e) => e.preventDefault());
    win.webContents.on("did-finish-load", () => {
      this.ready = true;
      this.sendSizes();
      this.send("island:view", this.current);
    });
    win.loadFile(path.join(__dirname, "island.html"));
    const mine = (e) => e.sender === win.webContents;
    ipcMain.on("island:mouse", (e, over) => {
      if (!mine(e) || win.isDestroyed()) return;
      // Clicks reach the island only while the pointer is on it.
      win.setIgnoreMouseEvents(!over, { forward: true });
      // Before any click: whose turn it is to have the keyboard.
      if (over) this.front = frontApp();
    });
    ipcMain.on("island:close", (e) => {
      if (!mine(e)) return;
      this.close();
      // The person was working in that app. × only stops Jiwa.
      const front = this.front;
      setTimeout(() => giveFront(front), 60);
    });
    ipcMain.on("island:open", (e) => mine(e) && this.open());
    const moved = () => {
      if (win.isDestroyed()) return;
      this.locate();
      if (this.place) {
        win.setBounds(this.place.bounds);
        this.sendSizes();
      }
      this.render();
    };
    for (const name of [
      "display-added",
      "display-removed",
      "display-metrics-changed",
    ])
      screen.on(name, moved);
    win.once("closed", () => {
      for (const name of [
        "display-added",
        "display-removed",
        "display-metrics-changed",
      ])
        screen.removeListener(name, moved);
    });
    return this.available;
  }
  locate() {
    this.place = findNotch(this.screen.getAllDisplays(), readNotches());
  }
  send(channel, value) {
    if (this.ready && !this.win.isDestroyed())
      this.win.webContents.send(channel, value);
  }
  sendSizes() {
    if (this.place) this.send("island:sizes", this.place.sizes);
  }
  // Everything the floating bar is told passes here first.
  ui(name, data) {
    if (name === "end") {
      const { wait, ...view } = noteFor(data);
      // The bar shows how it ended. Hiding it later mustn't replay that here.
      this.note = this.barVisible() ? null : { view, until: Date.now() + wait };
    } else if (name === "muted") this.muted = !!data;
    else this.mode = nextMode(this.mode, name, data);
    if (name === "listen") this.starting = Date.now() + 15000;
    if (name === "reset") {
      this.starting = 0;
      this.muted = false;
    }
    this.render();
  }
  // The voice moves with the microphone, about 16 times a second.
  level(bytes) {
    if (!["listen", "reply"].includes(this.current?.tone)) return;
    if (++this.blocks % 3) return;
    this.send("island:level", levelOf(bytes));
  }
  hide() {
    this.mode = this.note = null;
    this.starting = 0;
    this.muted = false;
    this.render();
  }
  render() {
    if (!this.win || this.win.isDestroyed()) return;
    const now = Date.now();
    const view =
      this.place &&
      islandView(
        {
          review: this.reviewing(),
          note: this.note,
          mode: this.mode,
          active: this.active(),
          starting: this.starting,
          bar: this.barVisible(),
          muted: !!this.muted,
        },
        now,
      );
    // Look again when a note or the start runs out.
    clearTimeout(this.timer);
    const next = [this.note?.until, this.starting].filter((t) => t > now);
    if (next.length)
      this.timer = setTimeout(
        () => this.render(),
        Math.min(...next) - now + 20,
      );
    if (view) {
      clearTimeout(this.hiding);
      // About what fits on the row under the notch.
      const detail = clip(this.tr(view.detail), 56);
      const tall = !!detail;
      this.current = {
        tone: view.tone,
        label: this.tr(view.label),
        detail,
        tall,
        muted: !!view.muted,
      };
      if (!this.win.isVisible()) this.win.showInactive();
      this.send("island:view", this.current);
    } else if (this.current) {
      this.current = null;
      this.send("island:view", null);
      // Let it fold back into the notch first.
      this.hiding = setTimeout(() => {
        if (this.current || this.win.isDestroyed()) return;
        this.win.setIgnoreMouseEvents(true, { forward: true });
        this.win.hide();
      }, 500);
    }
  }
}

module.exports = {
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
};
