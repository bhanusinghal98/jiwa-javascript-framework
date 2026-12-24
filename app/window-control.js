const { setTimeout: wait } = require("node:timers/promises");
const apps = {
  chrome: ["chrome.exe", "Google Chrome"],
  edge: ["msedge.exe", "Microsoft Edge"],
  brave: ["brave.exe", "Brave Browser"],
  firefox: ["firefox.exe", "Firefox"],
  notepad: ["notepad.exe", "TextEdit"],
  calculator: ["calculatorapp.exe", "Calculator"],
  files: ["explorer.exe", "Finder"],
  vscode: ["code.exe", "Visual Studio Code"],
  word: ["winword.exe", "Microsoft Word"],
  excel: ["excel.exe", "Microsoft Excel"],
  slack: ["slack.exe", "Slack"],
  spotify: ["spotify.exe", "Spotify"],
};
const operations = [
  "close_window",
  "minimize_window",
  "maximize_window",
  "restore_window",
  "snap_left",
  "snap_right",
];
const { knownWindow, matchesApp } = require("./open-check");
const { storeId } = require("./windows-apps");
const currentWindow =
  /^(?:active|current|foreground|(?:this|current|active|foreground|focused|selected)[ _-](?:app|window)|is window|yeh? window|is app|इस विंडो|यह विंडो|ये विंडो|इस ऐप)$/u;
function windowTarget(
  value,
  platform = process.platform,
  normalize = (s) => s,
) {
  if (typeof value !== "string") return;
  const s = value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/^the /, "");
  if (platform === "win32" && currentWindow.test(s)) return "active";
  const name = normalize(s.replace(/(?: ki| की)? (?:window|विंडो)$/u, ""));
  if (Object.hasOwn(apps, name)) return name;
  if (
    platform === "win32" &&
    !["desktop", "documents", "downloads", "videos", "pictures"].includes(
      name,
    ) &&
    knownWindow(name, "win32")
  )
    return name;
}
function windowCommand(
  input,
  platform = process.platform,
  normalize = (s) => s,
) {
  const s = input
    .toLowerCase()
    .replace(/[.!?।]+$/u, "")
    .trim()
    .replace(/^(?:(?:ab|phir|bhai|zara|भाई|अब|फिर|ज़रा)[, ]+)+/u, "")
    .replace(/^(?:google chrome|(?:गूगल )?क्रोम)(?= |$)/u, "chrome")
    .replace(/^कैलकुलेटर/u, "calculator")
    .replace(/^(?:vs code|visual studio code)/, "vscode")
    .replace(/(?:लेफ्ट|बाईं|बाएं|बायें|बायीं|बाएँ)(?= |$)/gu, "left")
    .replace(/(?:राइट|दाईं|दाएं|दायें|दायीं|दाएँ)(?= |$)/gu, "right")
    .replace(/\b(?:baayi|baye|baaye|baayen)\b/g, "left")
    .replace(/\b(?:daayi|daye|daaye|daayen)\b/g, "right")
    .replace(/(?:साइड|तरफ़?|taraf)/gu, "side")
    .replace(/(?:drag kar ?ke|ड्रैग कर ?के) (?=laga|लगा)/gu, "");
  const en = /^(close|minimi[sz]e|maximi[sz]e|restore) (.+)$/.exec(s);
  const hi =
    /^(.+?) (?:ko |को )?(band|close|minimi[sz]e|maximi[sz]e|restore|बंद)(?: kar do| kar de| karo| कर दो| कर दे| करो)?$/.exec(
      s,
    );
  if (en || hi) {
    const name = windowTarget(en?.[2] || hi[1], platform, normalize);
    if (!name) return;
    const action =
      (en?.[1] || hi[2]).replace(/^(band|बंद)$/, "close").replace("ise", "ize") +
      "_window";
    return { action, text: name };
  }
  if (!/(?:^| )(left|right)(?: |$)/.test(s)) return;
  const side =
    /^(?:(.*?) )?(left|right)(?: side| half)?(?: of (?:the )?screen| mein| me| par| pe| में| पर)?(?: laga ?(?:do|de)| lagao| kar ?(?:do|de)| rakho| rakh do| shift karo| drag (?:karo|kar do)| snap (?:karo|kar do)| लगा ?(?:दो|दे)| लगाओ| रख दो| ड्रैग करो| कर दो)?(?: screen ke)?$/u.exec(
      s,
    );
  if (!side) return;
  let subject = (side[1] || "")
    .replace(/^(?:snap|move|put|drag|dock|shift)(?: |$)/, "")
    .replace(/(?:^| )(?:to |on |onto )?(?:the|to|on|onto)$/, "")
    .replace(/(?:^| )(?:screen ke|screen ki|स्क्रीन के|स्क्रीन की)$/u, "")
    .replace(
      /(?:^| )(?:(?:minimi[sz]e|छोटा|drag|utha|उठा|ड्रैग) ?(?:karke|kar ke|ke|करके|कर|के))$/u,
      "",
    )
    .replace(/ (?:ko|को)$/u, "")
    .trim();
  if (
    /^(?:this|this one|it|isko|isse|ise|usko|use|isey|इसे|इसको|उसको|उसे)$/u.test(
      subject,
    ) ||
    (!subject && /(?:laga|lagao|लगा|rakho|snap |रख दो)/u.test(s))
  )
    subject = "active";
  const target = windowTarget(subject, platform, normalize);
  if (target) return { action: "snap_" + side[2], text: target };
}
function placement(op, box) {
  const half = Math.floor(box.width / 2);
  if (op === "snap_left") return { ...box, width: half };
  if (op === "snap_right")
    return { ...box, x: box.x + half, width: box.width - half };
  return { ...box };
}
// The list is in z-order, top first. With several windows of the app, use the
// active one, otherwise the one used most recently, instead of asking.
function choose(list, active) {
  if (!list.length) throw Error("No matching window is open.");
  if (list.includes(active)) return active;
  return list[0];
}
function atPlacement(rect, box) {
  return (
    rect &&
    ["x", "y", "width", "height"].every((k) => Math.abs(rect[k] - box[k]) <= 20)
  );
}
// Windows can clamp the requested width to an app's minimum. Keep the
// outer edge on screen, even when the window has to cross the midpoint.
function fittedPlacement(op, work, measured) {
  const box = placement(op, work);
  if (
    !measured ||
    measured.width <= box.width ||
    measured.width >= work.width - 20 ||
    Math.abs(measured.height - work.height) > 20
  )
    return box;
  return {
    ...box,
    width: measured.width,
    x: op === "snap_left" ? work.x : work.x + work.width - measured.width,
  };
}
// One bounded mouse fallback. Never press on unverified content or leave a
// button held if the user interrupts or the app disappears mid-drag.
async function dragToEdge({
  from,
  to,
  check,
  move,
  button,
  canStart,
  stillActive,
  sleep = wait,
}) {
  await check();
  if (!stillActive()) return false;
  move(from);
  await sleep(24);
  await check();
  if (!stillActive() || !canStart()) return false;
  try {
    button(true);
    for (let i = 1; i <= 12; i++) {
      await sleep(12);
      await check();
      if (!stillActive()) throw Error("Window changed while dragging.");
      const t = i / 12;
      move({
        x: Math.round(from.x + (to.x - from.x) * t),
        y: Math.round(from.y + (to.y - from.y) * t),
      });
    }
    await sleep(100);
    await check();
  } finally {
    button(false);
  }
  return true;
}
function windowsBackend() {
  const user = require("koffi").load("user32.dll");
  const active = user.func("void *GetForegroundWindow()");
  const top = user.func("void *GetTopWindow(void *)");
  const next = user.func("void *GetWindow(void *, uint32_t)");
  const visible = user.func("int IsWindowVisible(void *)");
  const titleLength = user.func("int GetWindowTextLengthW(void *)");
  const windowLong = user.func("int GetWindowLongW(void *, int)");
  const enabled = user.func("int IsWindowEnabled(void *)");
  const owner = user.func(
    "uint32_t GetWindowThreadProcessId(void *, _Out_ uint32_t *)",
  );
  const monitor = user.func("void *MonitorFromWindow(void *, uint32_t)");
  const info = user.func("int GetMonitorInfoW(void *, void *)");
  const probe = user.func(
    "intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, intptr_t, uint32_t, uint32_t, _Out_ uintptr_t *)",
  );
  const under = user.func("void *WindowFromPoint(int64_t)");
  const cursor = user.func("int GetCursorPos(void *)");
  const held = user.func("int16_t GetAsyncKeyState(int)");
  const mouse = user.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const cloaked = require("koffi")
    .load("dwmapi.dll")
    .func(
      "int DwmGetWindowAttribute(void *, uint32_t, _Out_ uint32_t *, uint32_t)",
    );
  const name = user.func("int GetClassNameW(void *, void *, int)");
  const show = user.func("int ShowWindowAsync(void *, int)");
  const post = user.func(
    "int PostMessageW(void *, uint32_t, uintptr_t, intptr_t)",
  );
  const iconic = user.func("int IsIconic(void *)");
  const zoomed = user.func("int IsZoomed(void *)");
  const rect = user.func("int GetWindowRect(void *, void *)");
  const snapshot = user.func("int GetWindowPlacement(void *, void *)");
  const reset = user.func("int SetWindowPlacement(void *, void *)");
  const place = user.func(
    "int SetWindowPos(void *, void *, int, int, int, int, uint32_t)",
  );
  const identify = require("./controls/front").windows();
  function pid(h) {
    const out = [0];
    return h && owner(h, out) ? out[0] : 0;
  }
  function bounds(buf, offset = 0) {
    const x = buf.readInt32LE(offset),
      y = buf.readInt32LE(offset + 4);
    return {
      x,
      y,
      width: buf.readInt32LE(offset + 8) - x,
      height: buf.readInt32LE(offset + 12) - y,
    };
  }
  function read(h) {
    const b = Buffer.alloc(16);
    return rect(h, b) ? bounds(b) : null;
  }
  function display(h, area) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(b.length);
    return info(monitor(h, 2), b)
      ? { full: bounds(b, 4), work: bounds(b, 20) }
      : { work: area, full: area };
  }
  function caption(h, p) {
    const out = [0];
    const packed = (BigInt(p.y) << 32n) | BigInt(p.x >>> 0);
    if (under(packed) !== h) return false;
    const xy = (p.y << 16) | (p.x & 65535);
    return !!probe(h, 0x84, 0, xy, 2, 60, out) && Number(out[0]) === 2; // HTCAPTION
  }
  async function drag(h, op, full, check, move, stillActive) {
    if (!move || !stillActive()) return false;
    const start = read(h);
    if (!start) return false;
    for (const y of [18, 26, 34]) {
      for (const t of [0.5, 0.65, 0.35, 0.78, 0.2]) {
        const from = {
          x: start.x + Math.round(start.width * t),
          y: start.y + y,
        };
        if (!caption(h, from)) continue;
        const to = {
          x: op === "snap_left" ? full.x : full.x + full.width - 1,
          y: full.y + Math.round(full.height / 2),
        };
        return dragToEdge({
          from,
          to,
          check,
          move,
          stillActive,
          canStart: () => {
            const point = Buffer.alloc(8);
            return (
              held(1) >= 0 &&
              held(2) >= 0 &&
              cursor(point) &&
              point.readInt32LE(0) === from.x &&
              point.readInt32LE(4) === from.y &&
              caption(h, from)
            );
          },
          button: (down) => mouse(down ? 2 : 4, 0, 0, 0, 0),
        });
      }
    }
    return false;
  }
  function matches(hwnd, app) {
    if (!hwnd || !visible(hwnd) || !enabled(hwnd) || next(hwnd, 4))
      return false;
    const hidden = [0];
    if (!cloaked(hwnd, 14, hidden, 4) && hidden[0]) return false;
    const buf = Buffer.alloc(512);
    const cls = buf.toString("utf16le", 0, 2 * name(hwnd, buf, 256));
    if (
      !cls ||
      /^(Progman|WorkerW|Shell_TrayWnd|Shell_SecondaryTrayWnd|Windows\.UI\.Core\.CoreWindow|#32768|tooltips_class32)$/i.test(
        cls,
      )
    )
      return false;
    if (app === "active") {
      const processId = pid(hwnd);
      if (!processId || processId === process.pid) return false;
      const front = identify(hwnd);
      return (
        !!front &&
        !/^(?:StartMenuExperienceHost|SearchHost|ShellExperienceHost|LockApp|TextInputHost)\.exe$/i.test(
          front.id,
        )
      );
    }
    if (app === "files" && cls !== "CabinetWClass") return false;
    if (
      ["chrome", "edge", "brave"].includes(app) &&
      cls !== "Chrome_WidgetWin_1"
    )
      return false;
    return matchesApp(
      app,
      identify(
        hwnd,
        !!storeId(app) || app === "calculator" || app === "settings",
      ),
      "win32",
    );
  }
  function matchingWindows(app) {
    const found = [],
      seen = new Set();
    for (
      let h = top(null);
      h && !seen.has(h) && seen.size < 4096;
      h = next(h, 2)
    ) {
      seen.add(h);
      if (matches(h, app)) found.push(h);
    }
    return found;
  }
  function select(app) {
    const foreground = active();
    if (matches(foreground, app)) return foreground;
    if (app === "active")
      throw Error("Bring the window you want to move to the front.");
    return choose(matchingWindows(app), active());
  }
  function layoutEntry(h, same) {
    function verify() {
      if (!same())
        throw Error("A layout window changed. Arrange the apps again.");
    }
    function save() {
      verify();
      const state = Buffer.alloc(44);
      state.writeUInt32LE(state.length);
      if (!snapshot(h, state))
        throw Error("Could not read the window position.");
      return state;
    }
    return {
      id: h,
      save,
      measure() {
        verify();
        return iconic(h) ? null : read(h);
      },
      async move(box, check) {
        verify();
        if (iconic(h) || zoomed(h)) {
          show(h, 9);
          await wait(240);
          await check();
          verify();
        }
        if (!place(h, null, box.x, box.y, box.width, box.height, 0x0010))
          throw Error("Windows could not move the window.");
        await wait(70);
        verify();
        return read(h);
      },
      async restore(state) {
        verify();
        if (!reset(h, state)) throw Error("Could not restore the window.");
        await wait(90);
        const current = save();
        if (
          current.readUInt32LE(8) !== state.readUInt32LE(8) ||
          !atPlacement(bounds(current, 28), bounds(state, 28))
        )
          throw Error("Could not verify the restored window.");
      },
    };
  }
  return (app, op, area) => {
    if (op === "minimize_all") {
      const scope = area;
      const seen = new Set(),
        views = [];
      for (
        let h = top(null);
        h && !seen.has(h) && seen.size < 4096;
        h = next(h, 2)
      ) {
        seen.add(h);
        if (scope && !scope.has(h)) continue;
        const owner = pid(h);
        if (
          !owner ||
          owner === process.pid ||
          !visible(h) ||
          iconic(h) ||
          !titleLength(h) ||
          windowLong(h, -20) & 0x80 ||
          !matches(h, "active")
        )
          continue;
        const handle = h;
        views.push({
          id: handle,
          minimize: () =>
            pid(handle) === owner &&
            !iconic(handle) &&
            matches(handle, "active") &&
            show(handle, 6),
          minimized: () => pid(handle) === owner && !!iconic(handle),
        });
      }
      return views;
    }
    if (op === "group")
      return matchingWindows(app).map((h) => {
        const owner = pid(h);
        return layoutEntry(
          h,
          () => owner && pid(h) === owner && matches(h, app),
        );
      });
    const h = select(app),
      boundPid = pid(h);
    const same = () => boundPid && pid(h) === boundPid && matches(h, app);
    if (op === "layout") return layoutEntry(h, same);
    const foreground = () => active() === h && same();
    return async (check, move) => {
      await check();
      if (!same() || select(app) !== h)
        throw Error("Window changed. Try again.");
      if (op === "close_window") {
        // SC_CLOSE respects the application's own unsaved-work prompt.
        if (!post(h, 0x112, 0xf060, 0))
          throw Error("Windows blocked the close request.");
        await wait(350);
        // A save prompt can disable the parent without closing it.
        return pid(h) === boundPid && visible(h)
          ? "Close requested. Check for a save prompt."
          : "Window closed";
      }
      const cmd = { minimize_window: 6, maximize_window: 3, restore_window: 9 }[
        op
      ];
      if (cmd) {
        if (!show(h, cmd)) throw Error("Windows blocked the window change.");
        await wait(280);
        if (
          !same() ||
          !(cmd === 6
            ? iconic(h)
            : cmd === 3
              ? zoomed(h)
              : !iconic(h) && !zoomed(h))
        )
          throw Error("The app did not accept the requested window state.");
        return (
          "Window " + { 6: "minimized", 3: "maximized", 9: "restored" }[cmd]
        );
      }
      if (iconic(h) || zoomed(h)) {
        show(h, 9);
        await wait(260);
      }
      const { work, full } = display(h, area);
      const box = placement(op, work);
      const start = read(h);
      if (!start) throw Error("Cannot read window bounds.");
      const then = performance.now();
      for (;;) {
        await check();
        if (!same() || (app === "active" && active() !== h))
          throw Error("Window changed while moving.");
        const t = Math.min(1, (performance.now() - then) / 160);
        const v = t * t * (3 - 2 * t);
        const n = (k) => Math.round(start[k] + (box[k] - start[k]) * v);
        if (!place(h, null, n("x"), n("y"), n("width"), n("height"), 0x0014))
          break;
        if (t === 1) break;
        await wait(16);
      }
      let actual = read(h);
      let fitted = fittedPlacement(op, work, actual);
      if (actual && fitted.width > box.width && !atPlacement(actual, fitted)) {
        await check();
        if (!same() || (app === "active" && active() !== h))
          throw Error("Window changed while moving.");
        place(h, null, fitted.x, fitted.y, fitted.width, fitted.height, 0x0014);
        await wait(55);
        actual = read(h);
      }
      if (
        !atPlacement(actual, fitted) &&
        (await drag(h, op, full, check, move, foreground))
      ) {
        await wait(300);
        actual = read(h);
        fitted = fittedPlacement(op, work, actual);
      }
      if (!same() || !atPlacement(actual, fitted))
        throw Error("This window could not be positioned on that side.");
      return op === "snap_left" ? "Window on the left" : "Window on the right";
    };
  };
}
let windows;
function visibleWindows(scope) {
  return (windows ??= windowsBackend())(null, "minimize_all", scope);
}
async function minimizeAll({ list = visibleWindows, check, delay = wait }) {
  await check();
  const views = await list();
  if (!views.length) return "No visible app windows to minimize.";
  // Freeze the set before changing focus. Never minimize a new window that
  // appeared halfway through this command or toggle a minimized one back.
  for (const win of views) {
    await check();
    await win.minimize();
  }
  let count = 0;
  for (let attempt = 0; attempt < 12; attempt++) {
    await delay(65);
    await check();
    count = views.filter((w) => w.minimized()).length;
    if (count === views.length) break;
  }
  if (count !== views.length)
    throw Error(
      "Minimized " +
        count +
        " of " +
        views.length +
        " windows. Check the remaining windows.",
    );
  return "Minimized " + count + (count === 1 ? " window" : " windows");
}
async function layoutWindow(name, platform = process.platform, group = false) {
  if (platform === "darwin") {
    const app = apps[name]?.[1] || { notes: "Notes", browser: "Safari" }[name];
    if (app) return require("./mac-layout").macLayout(app, undefined, group);
  }
  if (
    platform === "win32" &&
    name !== "active" &&
    windowTarget(name, platform)
  ) {
    try {
      return (windows ??= windowsBackend())(name, group ? "group" : "layout");
    } catch (error) {
      if (error.message === "No matching window is open.") return null;
      throw error;
    }
  }
  throw Error("Choose a supported desktop app.");
}
function planWindow(app, op, area, platform = process.platform) {
  app = windowTarget(app, platform);
  if (!app || !operations.includes(op))
    throw Error("Unsupported window command");
  if (platform === "win32")
    return (windows ??= windowsBackend())(app, op, area);
  if (platform !== "darwin")
    throw Error("Window commands require Windows or macOS.");
  return async (check) => {
    const { x, y, width, height } = placement(op, area);
    const name = apps[app][1];
    const action =
      op === "close_window"
        ? 'click (first button of w whose subrole is "AXCloseButton")'
        : op === "minimize_window"
          ? 'set value of attribute "AXMinimized" of w to true'
          : op === "restore_window"
            ? 'set value of attribute "AXMinimized" of w to false'
            : `set value of attribute "AXMinimized" of w to false
       set size of w to {${width},${height}}
       set position of w to {${x},${y}}`;
    await check();
    const verify =
      op === "close_window"
        ? ""
        : op === "minimize_window" || op === "restore_window"
          ? 'delay 0.15\n if (value of attribute "AXMinimized" of w) is not ' +
            (op === "minimize_window" ? "true" : "false") +
            ' then error "Window state did not change"'
          : "delay 0.15\n return (position of w) & (size of w)";
    const { stdout } = await require("node:util")
      .promisify(require("node:child_process").execFile)(
        "/usr/bin/osascript",
        [
          "-e",
          `tell application "System Events" to tell process "${name}"
        if (count windows) is not 1 and not frontmost then error "Select one window"
        set w to window 1
        ${action}
        ${verify}
      end tell`,
        ],
        { timeout: 4000 },
      )
      .catch(() => {
        throw Error("Select the app window and check Accessibility access.");
      });
    if (["snap_left", "snap_right", "maximize_window"].includes(op)) {
      const [left, top, w, h] = stdout.trim().split(",").map(Number);
      if (
        !atPlacement(
          { x: left, y: top, width: w, height: h },
          { x, y, width, height },
        )
      )
        throw Error("The window did not fit the requested position.");
    }
    return op === "close_window"
      ? "Window change requested"
      : "Window position or state verified";
  };
}
module.exports = {
  minimizeAll,
  visibleWindows,
  layoutWindow,
  windowTarget,
  dragToEdge,
  atPlacement,
  fittedPlacement,
  apps,
  operations,
  placement,
  choose,
  planWindow,
  windowCommand,
};
