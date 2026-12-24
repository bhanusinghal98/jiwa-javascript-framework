const { createHash } = require("node:crypto");
const { hit } = require("./controls/map");
const { named } = require("./controls/cost");

// Per utterance only. Keep neither clipboard contents nor the user's text.
class Attempts {
  constructor() {
    this.clear();
  }
  clear() {
    this.sent = new Set();
    this.unknown = false;
  }
  claim(step) {
    if (this.unknown)
      throw Error(
        "The previous input is unconfirmed. Inspect the result without sending more input.",
      );
    const a = step.action;
    if (
      ![
        "type",
        "attach_file",
        "gmail_compose",
        "close_tab",
        "close_window",
        "save_screenshot",
        "new_tab",
        "minimize_all",
        "record",
      ].includes(a) &&
      !(
        a.includes("click") &&
        /^(?:send|pay|delete|publish|submit|purchase|buy|transfer|confirm|upload)\b/i.test(
          step.target || "",
        )
      ) &&
      !["send", "pay", "delete", "agree", "run"].includes(step.effect)
    )
      return false;
    const key = createHash("sha256")
      .update(
        JSON.stringify([
          a.includes("click") ? "click" : a,
          step.text || "",
          step.count || 0,
          step.target?.toLowerCase() || "",
        ]),
      )
      .digest("hex");
    if (this.sent.has(key)) {
      this.unknown = true;
      throw Error(
        "Duplicate action blocked. Check the first result before asking again.",
      );
    }
    this.sent.add(key);
    return true;
  }
}
function semantic(label) {
  const pairs = {
    connect: "disconnect",
    disconnect: "connect",
    pause: "play",
    play: "pause",
    mute: "unmute",
    unmute: "mute",
    subscribe: "unsubscribe",
  };
  const name = String(label)
    .toLowerCase()
    .replace(/ button$/, "");
  return Object.hasOwn(pairs, name) ? pairs[name] : undefined;
}
function expectation(step, observation, items) {
  if (
    step.effect === "send" ||
    (step.action === "click" && named(step.target || "") === "send")
  ) {
    return {
      kind: "submission",
      window: items[0]?.target?.window,
      old: items.map((c) => c.target.control.id),
    };
  }
  if (step.action !== "click") return;
  const old = hit(items, step.x, step.y);
  const control = old?.target?.control;
  const selected = control?.selected;
  if (
    typeof selected === "boolean" &&
    ["switch", "checkbox", "tab", "radio"].includes(old.role)
  ) {
    const desired =
      step.desired ?? (["tab", "radio"].includes(old.role) || !selected);
    return {
      kind: "state",
      id: control.id,
      role: old.role,
      name: old.name,
      desired,
      window: old.target.window,
    };
  }
  if (step.videoTitle)
    return {
      kind: "video",
      title: step.videoTitle,
      window: old?.target.window,
    };
  // A named Connect button may retain a device name or change to a
  // bare status. A spinner, a nearby status label or a different window
  // must not confirm a click.
  const button = (name) =>
    String(name)
      .trim()
      .toLowerCase()
      .replace(/ button$/, "");
  const from = button(old?.name);
  if (
    old?.role === "button" &&
    from === button(step.target) &&
    /(?:^| )connect$/.test(from) &&
    (step.goal || from !== "connect") &&
    old.target.window &&
    control?.id
  ) {
    return {
      kind: "connection",
      window: old.target.window,
      id: control.id,
      prefix: from.slice(0, -7),
      x: old.x,
      y: old.y,
    };
  }
  const label = step.goal && semantic(step.target);
  if (label)
    return {
      kind: "label",
      name: label,
      window: old?.target.window,
      x: step.x,
      y: step.y,
    };
}
function proves(goal, items) {
  if (!goal || !items?.length) return false;
  const same = items.filter(
    (c) => !goal.window || c.target?.window === goal.window,
  );
  if (goal.kind === "connection") {
    const candidates = same.filter(
      (c) =>
        c.role === "button" &&
        c.target.control.id === goal.id &&
        Math.abs(c.x - goal.x) < 60 &&
        Math.abs(c.y - goal.y) < 50,
    );
    if (candidates.length !== 1) return false;
    const label = candidates[0].name
      .trim()
      .toLowerCase()
      .replace(/ button$/, "");
    return ["connected", "disconnect"].some(
      (name) => label === name || label === goal.prefix + name,
    );
  }
  if (goal.kind === "submission")
    return (
      !!goal.window &&
      same.some(
        (c) =>
          !goal.old.includes(c.target.control.id) &&
          /^(?:message sent|email sent|view sent message|संदेश भेजा गया)[.!]?$/iu.test(
            c.name,
          ),
      )
    );
  if (goal.kind === "state")
    return same.some(
      (c) =>
        c.target?.control?.id === goal.id &&
        c.role === goal.role &&
        c.name === goal.name &&
        c.target.control.selected === goal.desired,
    );
  if (goal.kind === "video")
    return (
      same.some(
        (c) =>
          c.role === "button" &&
          /^(?:pause|pause video)(?:\s*\(k\))?$/i.test(c.name),
      ) &&
      same.some(
        (c) =>
          c.role === "tab" &&
          c.target.control.selected === true &&
          c.name.toLowerCase().includes(goal.title),
      )
    );
  return (
    same.filter(
      (c) =>
        c.name.toLowerCase().replace(/ button$/, "") === goal.name &&
        Math.abs(c.x - goal.x) < 60 &&
        Math.abs(c.y - goal.y) < 50,
    ).length === 1
  );
}
async function verifyGoal(goal, guard, oldWindow, signal) {
  for (const ms of [0, 160, 340, 650]) {
    if (ms) await guard.delay(ms);
    signal.throwIfAborted();
    if (oldWindow && guard.activeWindow() !== oldWindow) return false;
    const items = await guard.map();
    signal.throwIfAborted();
    if (oldWindow && guard.activeWindow() !== oldWindow) return false;
    if (proves(goal, items)) return true;
  }
  return false;
}
class Progress {
  constructor(steps, start = 0) {
    this.steps = steps;
    this.states = steps.map((_, i) => (i < start ? "verified" : "waiting"));
  }
  mark(index, state) {
    this.states[index] = state;
    const completed = this.states.filter((s) => s === "verified").length;
    const total = this.states.length;
    const running = state === "running";
    const outcome = running
      ? "running"
      : completed === total
        ? "verified"
        : completed
          ? "partial"
          : state;
    return {
      index: index + 1,
      total,
      completed,
      running,
      stopped: !running && completed < total,
      outcome,
      states: [...this.states],
    };
  }
}
module.exports = {
  Attempts,
  Progress,
  expectation,
  semantic,
  proves,
  verifyGoal,
};
