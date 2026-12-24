// Two quick taps on the space bar turn Jiwa on, and off again. One tap on
// its own mutes Jiwa while it listens. This only watches: every space still
// reaches the app in front.
//
// A tap counts when the space bar is pressed briefly with no modifier held,
// after a pause in typing. For a pair, the second tap follows soon after the
// first with no other key in between. A tap is alone once that time passes
// with no key at all. So ordinary typing seldom looks like either, even two
// spaces after a full stop.
class DoubleTap {
  constructor({ gap = 420, tap = 300, quiet = 250 } = {}) {
    this.gap = gap; // ms from releasing the first tap to pressing the second
    this.tap = tap; // longest press that is still a tap
    this.quiet = quiet; // ms without other keys before the first tap
    this.keyAt = -Infinity; // when another key last went down
    this.pairAt = -Infinity; // when the last pair was completed
    this.reset();
  }
  reset() {
    this.pressedAt = null; // when the current press began
    this.first = null; // { up, count } of a finished first tap
    this.second = false; // the current press completed a double tap
  }
  // pressed: the space bar is down. count: every key press so far, from the
  // keyboard. modifiers: ⌘, ⌃, ⌥, ⇧ or fn is held. Returns "double" once for
  // each double tap, "single" once for a tap left alone, otherwise false.
  sample({ pressed, count, modifiers }, now) {
    // The count rose with the space bar up: another key was typed.
    if (this.count !== undefined && count !== this.count && !pressed)
      if (this.pressedAt == null) this.keyAt = now;
    this.count = count;
    if (modifiers) {
      this.reset();
      return false;
    }
    // No second tap came, and no other key: the tap was meant on its own.
    if (this.first && !pressed && now - this.first.up > this.gap) {
      const alone = this.first.lone && count === this.first.count;
      this.first = null;
      if (alone) return "single";
    }
    if (pressed && this.pressedAt == null) {
      this.pressedAt = now;
      // Straight after other keys, a space is more typing: “end.  Next”.
      this.settled = now - this.keyAt >= this.quiet;
      const first = this.first;
      this.first = null;
      // By the first tap's release its press was counted. Since then only
      // this press may count, though the counter can trail the key a moment.
      const between = first ? count - first.count : -1;
      if (first && now - first.up <= this.gap && between >= 0 && between <= 1) {
        this.second = true;
        return "double";
      }
      return false;
    }
    if (!pressed && this.pressedAt != null) {
      const brief = now - this.pressedAt <= this.tap;
      if (this.second) this.pairAt = now;
      // The tap that completed a pair never starts the next one. A third tap
      // straight after a pair may start a pair, but isn't one on its own.
      this.first =
        brief && !this.second && this.settled
          ? { up: now, count, lone: now - this.pairAt > this.gap }
          : null;
      this.pressedAt = null;
      this.second = false;
    }
    return false;
  }
}

// read() returns the sample DoubleTap expects. Returns a function that stops.
function watchDoubleSpace(
  read,
  onDouble,
  { every = 15, now = () => performance.now(), onSingle } = {},
) {
  const taps = new DoubleTap();
  const id = setInterval(() => {
    let state;
    try {
      state = read();
    } catch {
      return;
    }
    const tap = taps.sample(state, now());
    if (tap === "double") onDouble();
    else if (tap === "single") onSingle?.();
  }, every);
  return () => clearInterval(id);
}

// Windows keeps no count of key presses, so count them here: a key counts
// when a sample finds it down after a sample that found it up. held(vk) is
// GetAsyncKeyState, negative while the key is down.
const SPACE = 0x20;
const span = (from, to) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
// Keys that type, edit or move the caret, and the space bar. Not modifiers,
// function keys or mouse buttons.
const TYPING = [
  8,
  9,
  13,
  ...span(SPACE, 0x2e),
  ...span(0x30, 0x39),
  ...span(0x41, 0x5a),
  ...span(0x60, 0x6f),
  ...span(0xba, 0xc0),
  ...span(0xdb, 0xdf),
  0xe2,
];
// Shift, Ctrl, Alt and both Windows keys.
const MODIFIERS = [0x10, 0x11, 0x12, 0x5b, 0x5c];
function windowsSpaceKey(held) {
  const down = new Set();
  let count = 0;
  return () => {
    for (const vk of TYPING)
      if (held(vk) >= 0) down.delete(vk);
      else if (!down.has(vk)) {
        down.add(vk);
        count++;
      }
    return {
      pressed: down.has(SPACE),
      count,
      modifiers: MODIFIERS.some((vk) => held(vk) < 0),
    };
  };
}

module.exports = { DoubleTap, watchDoubleSpace, windowsSpaceKey };
