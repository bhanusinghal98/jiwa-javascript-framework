const { setTimeout: wait } = require("node:timers/promises");
const {
  controlMap,
  hints,
  hit,
  pointTarget,
  findLabel,
  aim,
  nameScore,
} = require("./map");
const { cost, needsHand } = require("./cost");
const { expectation, verifyGoal } = require("../evidence");

const uncertain =
  "No visible change. Inspect the next image. Do not repeat this input or assume it worked.";
const uncertainClick =
  "No visible change near the click. Inspect the new image for effects elsewhere. Do not repeat the click or assume it worked.";
const changed =
  "The screen changed. Check the result in the new image before continuing.";
const missedClick = "Nothing was clicked: the screen changed before the click.";
const safeKey =
  /^(?:tab|shift\+tab|escape|left|right|up|down|home|end|pageup|pagedown|primary\+[lfta=\-1-9]|ctrl\+(?:shift\+)?tab)$/i;

// A model cannot grant itself permission with a "confirmed" flag or a reply.
// Unknown targets get the same review as explicitly sensitive ones.
function centerButton(step, item) {
  return (
    step.action === "click" &&
    item?.role === "button" &&
    Math.abs(step.x - item.x) <= 1 &&
    Math.abs(step.y - item.y) <= 1
  );
}
function needsReview(step) {
  // A control's name comes from the active app and cannot establish intent.
  if (step.action.includes("click")) return true;
  if (step.action === "press")
    return step.effect === "send" || !safeKey.test(step.text);
  return [
    "record",
    "copy_region",
    "type",
    "close_window",
    "close_tab",
    "save_screenshot",
  ].includes(step.action);
}
const mutates = (s) =>
  s.action.includes("click") ||
  [
    "type",
    "press",
    "scroll",
    "open",
    "focus",
    "close_tab",
    "gmail_compose",
    "attach_file",
    ...require("../window-control").operations,
  ].includes(s.action);
function signature({ action, x, y, dy, text }, item) {
  if (action.includes("click")) {
    if (!item) {
      return Number.isFinite(x) && Number.isFinite(y)
        ? { action, x, y }
        : JSON.stringify([action]);
    }
    return JSON.stringify([action, item.target.window, item.target.control.id]);
  }
  if (action === "scroll") return JSON.stringify([action, dy]);
  return JSON.stringify([action, text]);
}
function repeats(attempt, retry) {
  if (!retry || typeof retry !== "object" || typeof attempt !== "object")
    return attempt === retry;
  return (
    attempt.action === retry.action &&
    Math.abs(attempt.x - retry.x) < 5 &&
    Math.abs(attempt.y - retry.y) < 5
  );
}
const changedMessage = "Paused · The target changed. Ask again.";
// The screen moved on before input was sent. Nothing was clicked or typed,
// so the caller can look again instead of stopping the person.
class Changed extends Error {
  constructor(message = changedMessage) {
    super(message);
    this.changed = true;
  }
}
// `reviewed`: the person had approved this exact step. That always stops.
const stale = (reviewed = false) => {
  throw Object.assign(new Changed(), { reviewed });
};
// Nothing was sent. In hands-free mode the model hears `recover` and looks
// again, instead of the person getting a pause they would have to click.
const halt = (message, recover) => Object.assign(Error(message), { recover });

class Guard {
  constructor({
    access,
    bounds,
    read,
    approve,
    patchMatches,
    showLabel,
    delay = wait,
    reviewMode = () => "all",
    front = () => null,
    activeWindow = () => null,
  }) {
    Object.assign(this, {
      access,
      bounds,
      read,
      approve,
      patchMatches,
      showLabel,
      delay,
      reviewMode,
      front,
      activeWindow,
    });
    this.reset();
  }
  asks(step, item, kind) {
    const mode = this.reviewMode();
    // Hands-free: the person already allowed everything they ask for,
    // sends included. Nothing waits for a click on Allow.
    if (mode === "never") return false;
    if (kind === "send" || step.effect === "send") return true;
    // A numbered selection is chosen locally from a badge, so it always gets
    // the preview and one-time approval promised in SECURITY.md.
    if (item?.number != null) return true;
    // Ask when a mistake would pay, send, delete, move or record something.
    if (mode === "matters") return !!kind;
    if (mode === "clicks")
      return step.action.includes("click") || step.action === "close_tab";
    return true;
  }
  reset(keepAccess = false) {
    this.controller?.abort();
    this.controller = new AbortController();
    // A numbered selection spans two commands and needs the original AX references.
    if (!keepAccess) this.access.close();
    this.observation = this.retry = this.cached = this.attempt = null;
    this.unverified = false;
    this.unverifiedClick = false;
    // Words typed for one request must never appear in a question about another.
    this.typed = null;
    this.typedBefore = false;
  }
  get signal() {
    return this.controller.signal;
  }
  // Remember what Opensky typed and in which window, so “Send” can show the
  // exact words. A window that can't be identified leaves them out. So does
  // typing twice, because the last words may be only part of the message.
  wrote(text) {
    const app = this.front();
    const again = this.typedBefore;
    this.typedBefore = true;
    this.typed = null;
    if (!app || again) return;
    if (!this.observation?.map) this.map().catch(() => {});
    this.typed = {
      app: app.id,
      window: this.looked,
      text,
      at: performance.now(),
    };
  }
  // Look again right before the question. The person may have moved to another
  // window of the same app since the last screen was read.
  async written(app, item) {
    const last = this.typed;
    if (!last || !app || last.app !== app.id) return "";
    if (performance.now() - last.at >= 3e5) return "";
    return (await this.inWindow(await last.window, item)) ? last.text : "";
  }
  async inWindow(window, item) {
    if (!window) return false;
    if (item)
      return (
        item.target.window === window &&
        !!(await this.access.run("matches", item.target))
      );
    await this.map();
    return (await this.looked) === window;
  }
  map() {
    const bounds = this.bounds();
    const snapshot = bounds
      ? this.access.run("snapshot")
      : Promise.resolve(null);
    this.looked = snapshot.then(
      (s) => s?.window || "",
      () => "",
    );
    return snapshot.then((s) => (bounds ? controlMap(s, bounds) : []));
  }
  // Bind the review to the exact control shown, even when several have
  // the same name. Never replace it with a new snapshot at this position.
  async select(item) {
    const { signal } = this;
    if (!(await this.access.run("matches", item.target))) stale();
    signal.throwIfAborted();
    const frame = await this.read();
    signal.throwIfAborted();
    if (!frame || hit([item], item.x, item.y) !== item) stale();
    this.observation = { frame, map: [item], window: this.activeWindow() };
  }
  async point(text, language) {
    const target = pointTarget(text, language);
    if (!target) return false;
    const { signal } = this;
    const item = findLabel(await this.map(), target);
    if (
      !item ||
      signal.aborted ||
      !(await this.access.run("matches", item.target)) ||
      signal.aborted
    )
      return false;
    this.showLabel({
      action: "label",
      text: target.label,
      x: item.x,
      y: item.y,
    });
    return true;
  }
  // Start a read only for a command, never for idle live video. Without
  // permission to share labels, model inference starts without waiting for it.
  async observe(frame, share = false) {
    if (!frame) {
      this.observation = null;
      this.access.close();
      return "";
    }
    const current = (this.observation = {
      frame,
      window: this.activeWindow(),
      map: this.map(),
    });
    if (!share) return "";
    const controls = await current.map;
    return this.observation === current ? hints(controls) : "";
  }
  // Put a model's click on the control it named, or on the middle of the
  // control it already hit. Uses the same local accessibility read as the
  // review, so nothing more leaves the computer.
  async aim(step) {
    const { signal, observation } = this;
    if (observation?.window && this.activeWindow() !== observation.window)
      stale();
    if (step.action.includes("click") && step.target && step.x == null) {
      let items = await (observation?.map || this.map());
      signal.throwIfAborted();
      // Retry an empty read during navigation, never a conflicting match.
      if (
        !items.length &&
        observation?.window &&
        this.activeWindow() === observation.window
      ) {
        await this.delay(125);
        signal.throwIfAborted();
        if (this.activeWindow() !== observation.window) stale();
        items = await this.map();
        signal.throwIfAborted();
      }
      if (observation?.window && this.activeWindow() !== observation.window)
        stale();
      const item = findLabel(items, { label: step.target });
      if (!item)
        throw new Changed(
          "No unique control with that name. Check the screen.",
        );
      await this.select(item);
      return { ...step, x: item.x, y: item.y };
    }
    if (
      !observation ||
      !step.action.includes("click") ||
      !Number.isFinite(step.x) ||
      !Number.isFinite(step.y)
    )
      return step;
    const bounds = this.bounds();
    if (!bounds) return step;
    let items;
    try {
      items = await (observation.map ??= this.map());
    } catch {
      return step;
    }
    signal.throwIfAborted();
    const found = aim(items, step, bounds);
    if (
      this.reviewMode() === "never" &&
      step.target &&
      !found?.named &&
      (found || items.some((item) => nameScore(item.name, step.target) === 3))
    )
      throw new Changed("The named control is not at this position.");
    if (!found) return step;
    return { ...step, x: found.x, y: found.y };
  }
  // Only for an unsent click. A new position must be independently identified
  // in the same window. A matching screenshot patch alone is insufficient.
  async refind(step, check) {
    const { signal, observation } = this;
    if (observation?.window && this.activeWindow() !== observation.window)
      return null;
    this.cached = null;
    const previous = await observation?.map;
    signal.throwIfAborted();
    const old = previous && hit(previous, step.x, step.y);
    const window = old?.target.window || previous?.[0]?.target.window;
    if (!window || old?.number != null) return null;
    const sameName = old && (!step.target || nameScore(old.name, step.target));
    const label = sameName ? old.name : step.target;
    if (!label) return null;
    await check();
    let frame, items;
    // A busy app sometimes exposes an empty tree while drawing. Retry only
    // the read. A conflicting, ambiguous or changed identity is final.
    for (const ms of [110, 165]) {
      await this.delay(ms);
      signal.throwIfAborted();
      await check();
      if (observation.window && this.activeWindow() !== observation.window)
        return null;
      frame = await this.read();
      signal.throwIfAborted();
      if (!frame) return null;
      items = await this.map();
      signal.throwIfAborted();
      await check();
      if (items.length || (await this.looked)) break;
    }
    const item = findLabel(items, { label });
    if (
      !item ||
      item.target.window !== window ||
      (sameName && item.role !== old.role) ||
      (step.desired != null &&
        (!sameName ||
          item.target.control.selected !== !step.desired ||
          item.target.control.id !== old.target.control.id)) ||
      ((!step.target || step.ordinalOnly) &&
        item.target.control.id !== old.target.control.id) ||
      hit(items, item.x, item.y) !== item ||
      observation !== this.observation ||
      (observation.window && this.activeWindow() !== observation.window)
    )
      return null;
    this.observation = { frame, map: items, window: observation.window };
    return { ...step, x: item.x, y: item.y };
  }
  takeFrame() {
    const cached = this.cached;
    this.cached = null;
    return cached && performance.now() - cached.at < 180 ? cached.frame : null;
  }
  async before(
    step,
    check,
    {
      requireReview = false,
      usePointer = false,
      retargeted = false,
      claim,
    } = {},
  ) {
    const { signal, observation } = this;
    this.cached = null;
    signal.throwIfAborted();
    if (this.unverified && !observation?.map && mutates(step))
      throw halt(
        "Paused · Waiting for a new screen.",
        "Nothing was sent: the last input was not checked yet. Look at the new screenshot first.",
      );
    const click = step.action.includes("click");
    if (
      click &&
      observation?.window &&
      this.activeWindow() !== observation.window
    )
      stale();
    const item =
      click && step.x != null && observation
        ? hit(await (observation.map ??= this.map()), step.x, step.y)
        : null;
    signal.throwIfAborted();
    if (mutates(step)) {
      this.attempt = signature(step, item);
      if (repeats(this.attempt, this.retry))
        throw halt(
          "Paused · That action had no visible effect.",
          "Nothing was sent: this exact input was already tried and nothing changed. Do not repeat it. Look at the new screenshot and try another way: the correct element, a slightly different point inside it, double_click, the keyboard, or scrolling.",
        );
    }
    const review = needsReview(step, item);
    if (!click && !review) return {};
    await check();
    const frame = observation?.frame ?? (await this.read());
    signal.throwIfAborted();
    if (!frame) stale();
    if (!observation && !this.observation)
      this.observation = { frame, map: null, window: this.activeWindow() };
    // A saved sequence can outlive the connection for which someone
    // reduced model prompts. Always review its sensitive steps.
    const app = review ? this.front() : null;
    const kind = review ? cost(step, { item, app }) : null;
    let reviewed = false;
    if (review && (requireReview || this.asks(step, item, kind))) {
      reviewed = true;
      const typed = this.typed;
      const words = await this.written(app, item);
      signal.throwIfAborted();
      const proposal = {
        step,
        item,
        frame,
        signal,
        kind,
        app,
        words,
        hand: needsHand(step, kind, item),
      };
      if (!(await this.approve(proposal))) throw Error("Action cancelled");
      signal.throwIfAborted();
      await this.delay(85);
      signal.throwIfAborted();
      await check(true);
      // The question was about this app. Never answer it in another one.
      if (app && this.front()?.id !== app.id) stale(true);
      // It also quoted words from one window, so the key must go to that one.
      if (words && !(await this.inWindow(await typed.window, item)))
        stale(true);
      signal.throwIfAborted();
    }
    // Windows binds Close to a specific native window and rechecks its
    // handle before posting SC_CLOSE. A moving page is still that window.
    if (
      step.action === "close_tab" ||
      (step.action === "close_window" && process.platform === "win32")
    )
      return { reviewed };
    // A target must still look as it did in the proposal after confirmation.
    // This also protects unlabelled controls and apps with no accessibility API.
    {
      const now = await this.read();
      signal.throwIfAborted();
      if (!this.patchMatches(frame, now, step)) {
        // A live page can still be animating around the recovered button.
        // Windows checks the exact control at the final cursor position.
        if (
          retargeted &&
          usePointer &&
          item &&
          !reviewed &&
          this.reviewMode() === "never"
        )
          return { frame: now, target: item.target, reviewed };
        // What the person approved must be what is clicked. Otherwise the
        // page simply moved on since the model looked: find the control it
        // named on the current screen instead of giving up.
        // The hands-free dispatcher can retry both here and after the
        // cursor travels. Use the same window-bound lookup at both points.
        if (reviewed || !click || this.reviewMode() === "never")
          stale(reviewed);
        const again = await this.relook(step, now, check);
        if (!again) stale();
        return again;
      }
    }
    await check();
    if (!item) return { frame, reviewed };
    if (!usePointer && centerButton(step, item)) {
      // Native activation can await a slow app. Preserve takeover while it runs.
      let paused;
      const poll = setInterval(
        () =>
          Promise.resolve()
            .then(() => check())
            .catch((error) => {
              if (!signal.aborted && !paused) {
                paused = error;
                this.access.close();
              }
            }),
        35,
      );
      let ok;
      try {
        claim?.(item);
        ok = await this.access.run("press", { ...item.target, check });
      } finally {
        clearInterval(poll);
      }
      if (paused) throw paused;
      signal.throwIfAborted();
      // A timed-out activation may have succeeded. Never send a second click.
      if (!ok) {
        this.uncertainClick();
        throw halt(
          "Paused · Couldn’t confirm this button. No second click was sent.",
          "The button press could not be confirmed. Do not repeat it. Inspect the new screenshot before continuing.",
        );
      }
      return { pressed: true };
    }
    return { frame, target: item.target, reviewed };
  }
  // Look at the current screen again and find the control the model named.
  // Only a named, unambiguous match close to the model's point counts, and
  // never one that would need the person's approval.
  async relook(step, frame, check) {
    const { signal } = this;
    if (!step.target || !Number.isFinite(step.x) || !Number.isFinite(step.y))
      return null;
    const bounds = this.bounds();
    if (!bounds) return null;
    let items;
    try {
      items = await this.map();
    } catch {
      return null;
    }
    signal.throwIfAborted();
    const found = aim(items, step, bounds);
    if (!found?.named) return null;
    const next = { ...step, x: found.x, y: found.y };
    if (
      needsReview(next) &&
      this.asks(
        next,
        found.item,
        cost(next, { item: found.item, app: this.front() }),
      )
    )
      return null;
    this.observation = {
      frame,
      map: Promise.resolve(items),
      window: this.activeWindow(),
    };
    this.attempt = signature(next, found.item);
    await check();
    signal.throwIfAborted();
    return { frame, target: found.item.target, step: next };
  }
  async recheck({ target, frame, reviewed = false }, step, point) {
    const { signal } = this;
    const window = this.observation?.window;
    if (window && this.activeWindow() !== window) stale(reviewed);
    if (target) {
      const verified = await this.access.run(
        "matches",
        point ? { ...target, point } : target,
      );
      signal.throwIfAborted();
      if (window && this.activeWindow() !== window) stale(reviewed);
      // A slow or flaky accessibility read is not proof of change. Accept
      // an unreviewed click only if the picture there still matches. An
      // approved target must be confirmed exactly.
      if (!verified) {
        if (reviewed) stale(true);
        if (this.reviewMode() === "never") stale();
        const now = await this.read();
        signal.throwIfAborted();
        if (window && this.activeWindow() !== window) stale();
        if (!this.patchMatches(frame, now, step)) stale();
        return;
      }
      // Windows verified the same control at the actual click point. Hover
      // effects from our own cursor can change its pixels without moving it.
      if (point) return;
    }
    signal.throwIfAborted();
    const now = await this.read();
    signal.throwIfAborted();
    if (
      (window && this.activeWindow() !== window) ||
      !this.patchMatches(frame, now, step)
    )
      stale(reviewed);
  }
  uncertainClick() {
    this.unverified = this.unverifiedClick = true;
    this.retry = this.attempt;
    this.observation = this.cached = null;
  }
  async after(step, more) {
    if (!mutates(step)) return "";
    // Any other input can send the words or open another conversation.
    if (!["type", "scroll"].includes(step.action)) this.typed = null;
    const { signal, observation } = this;
    if (!observation) return "";
    const next = async () => {
      signal.throwIfAborted();
      const frame = await this.read();
      signal.throwIfAborted();
      if (!frame) throw Error("No current screen. Paused.");
      return frame;
    };
    const local =
      step.action.includes("click") &&
      Number.isFinite(step.x) &&
      Number.isFinite(step.y);
    const unchanged = (frame) =>
      frame === observation.frame ||
      (local && this.patchMatches(observation.frame, frame, step));
    let frame = await next();
    let same = unchanged(frame);
    // A slow dialog should not cause the next step to land on the old UI.
    // Poll for visual feedback only, without resending input.
    for (const ms of more && (local || step.action === "open")
      ? [120, 180, 260]
      : [120]) {
      if (!same) break;
      // If only unrelated areas are moving, a full-screen refresh is already
      // available to the model. Don't keep waiting on a ticking clock.
      if (ms > 120 && frame !== observation.frame) break;
      await this.delay(ms);
      frame = await next();
      same = unchanged(frame);
    }
    const goal =
      (local || step.effect === "send") &&
      expectation(step, observation, (await observation.map) || []);
    if (goal) {
      same = !(await verifyGoal(goal, this, observation.window, signal));
      if (!same) frame = await next();
    }
    signal.throwIfAborted();
    this.unverified = same;
    this.unverifiedClick = same && local;
    this.retry = this.unverified ? this.attempt : null;
    this.cached = { frame, at: performance.now() };
    // Another complete call can arrive in this same model response.
    // Keep its baseline, but never reuse the previous control identities.
    this.observation = { frame, map: null, window: this.activeWindow() };
    return this.unverified
      ? (local ? uncertainClick : uncertain) +
          (more ? " Remaining actions were skipped." : "")
      : changed;
  }
}
module.exports = { Guard, Changed, needsReview, mutates, missedClick };
