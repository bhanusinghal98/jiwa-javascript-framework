// Bind once. No shell or helper process on the input path.
const ffi = require("koffi");
const {
  filterIdleKeyState,
  windowsTyping,
  waitForApprovalRelease,
  waitForEnterRelease,
} = require("./input-guard");
const { normalizeShortcut } = require("./commands");
const { windowsSpaceKey } = require("./double-space");
const mac = process.platform === "darwin";
const keys = {
  enter: [36, 13],
  tab: [48, 9],
  space: [49, 32],
  escape: [53, 27],
  backspace: [51, 8],
  delete: [117, 46],
  left: [123, 37],
  right: [124, 39],
  down: [125, 40],
  up: [126, 38],
  home: [115, 36],
  end: [119, 35],
  pageup: [116, 33],
  pagedown: [121, 34],
  primary: [55, 17],
  ctrl: [59, 17],
  shift: [56, 16],
  alt: [58, 18],
  meta: [55, 91],
  "-": [27, 189],
  "=": [24, 187],
  ",": [43, 188],
  ".": [47, 190],
  "/": [44, 191],
  "[": [33, 219],
  "]": [30, 221],
};
[
  0, 11, 8, 2, 14, 3, 5, 4, 34, 38, 40, 37, 46, 45, 31, 35, 12, 15, 1, 17, 32,
  9, 13, 7, 16, 6,
].forEach((code, i) => (keys[String.fromCharCode(97 + i)] = [code, 65 + i]));
[29, 18, 19, 20, 21, 23, 22, 26, 28, 25].forEach(
  (code, i) => (keys[i] = [code, 48 + i]),
);

function quartz() {
  const lib = ffi.load(
    "/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices",
  );
  const point = ffi.struct("SkyPoint", { x: "double", y: "double" });
  const mouse = lib.func("CGEventCreateMouseEvent", "void *", [
    "void *",
    "int",
    point,
    "int",
  ]);
  const wheel = lib.func(
    "void *CGEventCreateScrollWheelEvent(void *, int, uint32_t, ...)",
  );
  const keyboard = lib.func(
    "void *CGEventCreateKeyboardEvent(void *, uint16_t, bool)",
  );
  const unicode = lib.func(
    "void CGEventKeyboardSetUnicodeString(void *, unsigned long, const void *)",
  );
  const flags = lib.func("void CGEventSetFlags(void *, uint64_t)");
  const field = lib.func(
    "void CGEventSetIntegerValueField(void *, int, int64_t)",
  );
  const post = lib.func("void CGEventPost(int, void *)");
  const release = lib.func("void CFRelease(void *)");
  const idle = lib.func(
    "double CGEventSourceSecondsSinceLastEventType(int, uint32_t)",
  );
  // State 1 is the keyboard itself, so keys Jiwa sends never count here.
  const keyState = lib.func("bool CGEventSourceKeyState(int, uint16_t)");
  const buttonState = lib.func("bool CGEventSourceButtonState(int, uint32_t)");
  const pressCount = lib.func(
    "uint32_t CGEventSourceCounterForEventType(int, uint32_t)",
  );
  const flagsState = lib.func("uint64_t CGEventSourceFlagsState(int)");
  // ⇧ ⌃ ⌥ ⌘ and fn. Caps Lock doesn't stop a tap.
  const modifierMask = 0x9e0000;
  const emit = (e) => {
    post(0, e);
    release(e);
  };
  return {
    typing: () => idle(1, 10) < 0.032,
    pressing: () => [0, 1, 2, 3, 4].some((button) => buttonState(1, button)),
    spaceKey: () => ({
      pressed: keyState(1, keys.space[0]),
      count: pressCount(1, 10),
      modifiers: (Number(flagsState(1)) & modifierMask) !== 0,
    }),
    move: (p) => emit(mouse(null, 5, p, 0)),
    click(p, button, count) {
      const right = button === "right";
      for (let i = 1; i <= count; i++)
        for (const type of right ? [3, 4] : [1, 2]) {
          const e = mouse(null, type, p, +right);
          field(e, 1, i);
          emit(e);
        }
    },
    scroll: (dy) => emit(wheel(null, 0, 1, "int", -dy)),
    key(code, down, mask) {
      const e = keyboard(null, code, down);
      flags(e, mask);
      emit(e);
    },
    type(value) {
      for (const chunk of value.match(/.{1,12}/gsu) || []) {
        for (const down of [true, false]) {
          const e = keyboard(null, 0, down);
          flags(e, 0);
          unicode(e, chunk.length, Buffer.from(chunk, "utf16le"));
          emit(e);
        }
      }
    },
  };
}
function windows() {
  const lib = ffi.load("user32.dll");
  const move = lib.func("int SetCursorPos(int, int)");
  const mouse = lib.func(
    "void mouse_event(uint32_t, uint32_t, uint32_t, uint32_t, uintptr_t)",
  );
  const send = lib.func("uint32_t SendInput(uint32_t, const void *, int)");
  const active = lib.func("void *GetForegroundWindow()");
  const windowAt = lib.func("void *WindowFromPoint(int64_t)");
  const ancestor = lib.func("void *GetAncestor(void *, uint32_t)");
  const getRect = lib.func("int GetWindowRect(void *, void *)");
  const cursorPosition = lib.func("int GetCursorPos(void *)");
  function pointerPosition() {
    const p = Buffer.alloc(8);
    if (!cursorPosition(p)) throw Error("Could not read the mouse position.");
    return { x: p.readInt32LE(0), y: p.readInt32LE(4) };
  }
  // POINT is passed by value as two signed LONGs, including on displays
  // with a negative origin. Use physical pixels for all Win32 hit tests.
  function pointerWindow({ x, y }) {
    const point = (BigInt(y) << 32n) | BigInt(x >>> 0);
    const child = windowAt(point);
    return child && ancestor(child, 2);
  }
  function scrollPoint(window, point, header = 0) {
    if (!window || active() !== window) return null;
    const rect = Buffer.alloc(16);
    if (!getRect(window, rect)) return null;
    // The tab and address bars share the browser's top-level HWND with
    // the webpage. A wheel event there may never reach the document.
    if (
      pointerWindow(point) === window &&
      point.y >= rect.readInt32LE(4) + header &&
      point.x > rect.readInt32LE(0) + 8 &&
      point.x < rect.readInt32LE(8) - 8 &&
      point.y < rect.readInt32LE(12) - 8
    )
      return point;
    const center = {
      x: Math.floor((rect.readInt32LE(0) + rect.readInt32LE(8)) / 2),
      y: Math.floor((rect.readInt32LE(4) + rect.readInt32LE(12)) / 2),
    };
    return pointerWindow(center) === window ? center : null;
  }
  const threadInfo = lib.func("int GetGUIThreadInfo(uint32_t, void *)");
  // GUITHREADINFO has two DWORDs, six HWNDs and a RECT. Read only the
  // focused HWND. Never read the field value, window title or clipboard.
  const pointerSize = process.arch === "ia32" ? 4 : 8;
  const gui = Buffer.alloc(24 + 6 * pointerSize);
  gui.writeUInt32LE(gui.length);
  function focusedControl() {
    if (!threadInfo(0, gui)) return null;
    const offset = 8 + pointerSize;
    return (
      (pointerSize === 8
        ? gui.readBigUInt64LE(offset)
        : gui.readUInt32LE(offset)) || null
    );
  }
  const focus = lib.func("int SetForegroundWindow(void *)");
  const lastInput = lib.func("int GetLastInputInfo(void *)");
  const tick = ffi.load("kernel32.dll").func("uint32_t GetTickCount()");
  const info = Buffer.alloc(8);
  info.writeUInt32LE(info.length);
  const held = filterIdleKeyState(
    lib.func("int16_t GetAsyncKeyState(int)"),
    () => (lastInput(info) ? (tick() - info.readUInt32LE(4)) >>> 0 : 0),
    () => (lastInput(info) ? info.readUInt32LE(4) : null),
  );
  // Page Up through the arrows and Delete share scan codes with the keypad.
  // Without the extended flag, Num Lock makes Windows release Shift around them.
  const extended = new Set([33, 34, 35, 36, 37, 38, 39, 40, 46]);
  function key(code, down, unicode = false) {
    const b = Buffer.alloc(40);
    b.writeUInt32LE(1);
    b.writeUInt16LE(code, unicode ? 10 : 8);
    b.writeUInt32LE(
      (unicode ? 4 : extended.has(code) ? 1 : 0) | (down ? 0 : 2),
      12,
    );
    if (!send(1, b, 40)) throw Error("Windows blocked input to this window.");
  }
  return {
    active,
    pointerWindow,
    pointerPosition,
    scrollPoint,
    focusedControl,
    isWindow: lib.func("int IsWindow(void *)"),
    focus,
    typing: () => windowsTyping(held),
    pressing: () => [1, 2, 4, 5, 6].some((button) => held(button) < 0),
    spaceKey: windowsSpaceKey(held),
    enterHeld: () => held(13) < 0,
    waitForApprovalRelease: (options) => waitForApprovalRelease(held, options),
    waitForEnterRelease: (options) => waitForEnterRelease(held, options),
    move: (p) =>
      held.pointerInput(() => {
        if (!move(p.x, p.y)) throw Error("Windows could not move the pointer.");
      }),
    click(p, button, count) {
      held.pointerInput(() => {
        const flag = button === "right" ? 8 : 2;
        for (let i = 0; i < count; i++) {
          mouse(flag, 0, 0, 0, 0);
          mouse(flag * 2, 0, 0, 0, 0);
        }
      });
    },
    scroll: (dy) => held.pointerInput(() => mouse(2048, 0, 0, -dy >>> 0, 0)),
    key: (code, down) => key(code, down),
    type(value) {
      for (let i = 0; i < value.length; i++)
        for (const down of [true, false]) key(value.charCodeAt(i), down, true);
    },
  };
}
const driver = mac ? quartz() : windows();
driver.press = (value) => {
  const chord = normalizeShortcut(value).split("+");
  const modifiers = {
    primary: 1 << 20,
    meta: 1 << 20,
    shift: 1 << 17,
    ctrl: 1 << 18,
    alt: 1 << 19,
  };
  if (
    chord.length > 5 ||
    chord.some(
      (k, i) =>
        !Object.hasOwn(keys, k) ||
        (i < chord.length - 1 && !Object.hasOwn(modifiers, k)),
    )
  )
    throw Error("Unsupported shortcut");
  let mask = 0;
  const held = [];
  try {
    for (const k of chord) {
      mask |= modifiers[k] || 0;
      driver.key(keys[k][mac ? 0 : 1], true, mask);
      held.unshift(k);
    }
  } finally {
    for (const k of held) {
      mask &= ~(modifiers[k] || 0);
      driver.key(keys[k][mac ? 0 : 1], false, mask);
    }
  }
};
module.exports = driver;
