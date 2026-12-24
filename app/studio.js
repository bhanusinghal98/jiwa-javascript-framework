const fs = require("node:fs");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { local, declinedAction } = require("./commands");
const { clean, desktopRequest } = require("./desktop-voice");
const { planRequest } = require("./task-plan");
const { research, report, save, draft } = require("./research");
const day = 86400000;
const privateText =
  /[@\\/:]|www\.|[\p{Cc}\p{Cf}]|\b(?:password|secret|passcode|credential|otp|token|api[ _-]?key|bank|pin|bearer|login|ssn|credit card)\b|पासवर्ड|(?:\d[ -]?){7}|[\w-]{32}/iu;
function field(value, max = 160) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    privateText.test(value)
  )
    throw Error(
      "Use short plain text without private details, links or account numbers.",
    );
  return value.trim().replace(/\s+/gu, " ");
}
function label(s) {
  const value = field(s, 42).toLowerCase();
  if (!/^[\p{L}\p{M}0-9 -]+$/u.test(value))
    throw Error("Use words and numbers for the name.");
  return value;
}
function permitted(t) {
  if (!t) return false;
  if (t.kind === "plan") return t.steps.every(permitted);
  if (t.kind === "local")
    return (
      t.step.text !== "active" &&
      [
        "open",
        "snap_left",
        "snap_right",
        "maximize_window",
        "restore_window",
        "minimize_window",
      ].includes(t.step.action)
    );
  return t.kind === "workspace" || t.kind === "layout";
}
function parseCommand(input, platform) {
  if (
    typeof input !== "string" ||
    privateText.test(input) ||
    declinedAction(input)
  )
    return;
  const step = local(input, "auto", platform);
  const t =
    planRequest(input, platform) ||
    desktopRequest(input, platform) ||
    (step && { kind: "local", step });
  if (permitted(t)) return t;
}
function duration(n, unit) {
  return Number(n) * (/^(?:h|gh|घ)/iu.test(unit) ? 3600000 : 60000);
}
function intent(raw, phrases) {
  if (typeof raw !== "string" || !raw.trim() || declinedAction(raw)) return;
  const text = raw
    .trim()
    .replace(/^(?:(?:hey jiwa|jiwa|please|bhai|ab)[, ]+)+/i, "")
    .replace(/[.?!।]+$/u, "");
  const lower = clean(text);
  const direct = phrases.find((r) => r.name === lower);
  if (direct) return { op: "run", name: direct.name };
  let m;
  if (
    (m =
      /^(?:what did (?:we discuss|i ask) about|search my (?:recent )?history for) (.+)$/i.exec(
        text,
      ))
  )
    return { op: "history", text: m[1] };
  if ((m = /^(?:remember|pin) (?:your |the )?last answer as (.+)$/i.exec(text)))
    return { op: "pin", name: m[1] };
  if (
    (m =
      /^(?:save routine|update routine|routine banao) (.+?)(?:\s*[:=]\s*| as | means )(.+)$/i.exec(
        text,
      ))
  )
    return { op: "save", name: m[1], text: m[2] };
  if ((m = /^(?:run routine|start routine|routine chalao) (.+)$/i.exec(text)))
    return { op: "run", name: m[1] };
  if ((m = /^(?:delete|forget) routine (.+)$/i.exec(text)))
    return { op: "deleteRoutine", name: m[1] };
  if (
    (m =
      /^(?:remember (?:that )?|actually,? |yaad rakho (?:ki )?|याद रखो )(?:my )?(.+?)(?: is | hai |\s*=\s*)(.+)$/iu.exec(
        text,
      ))
  )
    return { op: "remember", name: m[1], text: m[2] };
  if (
    (m =
      /^(?:what(?:'s| is) my |recall my |mera |meri )(.+?)(?: kya hai)?$/i.exec(
        text,
      )) &&
    (/^(?:what|recall)/i.test(text) || / kya hai$/i.test(text))
  )
    return { op: "recall", name: m[1] };
  if ((m = /^forget my (.+)$/i.exec(text)))
    return { op: "deleteFact", name: m[1] };
  if (
    (m =
      /^(?:remind me|research) in (\d+) (minutes?|mins?|hours?|hrs?)(?: to)? (.+)$/i.exec(
        text,
      ))
  )
    return {
      op: lower.startsWith("research") ? "research" : "remind",
      text: m[3],
      delay: duration(m[1], m[2]),
    };
  if (
    (m =
      /^(\d+) (minute|min|ghante|मिनट|घंटे) (?:baad|बाद) (.+?) (?:yaad dilana|yaad dila do|याद दिलाना)$/iu.exec(
        text,
      ))
  )
    return { op: "remind", text: m[3], delay: duration(m[1], m[2]) };
  if (
    (m =
      /^research (.+?) in (?:the )?background(?: (?:while|and) (.+))?$/i.exec(
        text,
      ))
  )
    return { op: "research", text: m[1], also: m[2] };
  if (
    (m =
      /^(?:background mein |background me )?(.+?) (?:par |pe )?research (?:karo|kar do)$/i.exec(
        text,
      )) &&
    !/^(?:type|write|search|dictate|likho|लिखो|google|youtube)\s/iu.test(text)
  )
    return { op: "research", text: m[1] };
  if (
    (m =
      /^save (?:the )?(?:latest |last )?(?:research )?(report|slides)$/i.exec(
        text,
      ))
  )
    return { op: m[1].toLowerCase() };
  if (
    (m = /^draft (?:the )?(?:latest )?report (?:email )?to (\S+)$/i.exec(text))
  )
    return { op: "draft", to: m[1] };
  // Malformed definitions must never be handed to a model as desktop steps.
  if (
    /^(?:(?:save|update|run|start|delete|forget) routine\b|remember |yaad rakho |remind me in |research in \d|draft report to )/i.test(
      text,
    )
  )
    return { op: "help" };
}
class Studio {
  constructor(platform = process.platform) {
    this.platform = platform;
    this.data = { facts: [], routines: [], jobs: [] };
    this.active = new Map();
    this.counts = new Map();
    this.suggestions = [];
    this.now = Date.now;
  }
  init({
    directory,
    documents,
    storage,
    sync,
    notify,
    request,
    now = Date.now,
    timer = true,
  }) {
    Object.assign(this, { storage, documents, sync, notify, request, now });
    this.file = path.join(directory, "jiwa-tasks.enc");
    try {
      this.persist =
        !!storage?.isEncryptionAvailable?.() &&
        (this.platform !== "linux" ||
          storage.getSelectedStorageBackend?.() !== "basic_text");
      if (this.persist && fs.existsSync(this.file)) {
        const value = JSON.parse(
          storage.decryptString(fs.readFileSync(this.file)),
        );
        if (
          !["facts", "routines", "jobs"].every((key) =>
            Array.isArray(value[key]),
          )
        )
          throw Error();
        this.data = value;
        for (const j of this.data.jobs) {
          delete j.saving;
          if (j.status === "working") j.status = "interrupted";
          if (j.status === "scheduled" && j.at <= this.now())
            j.status = "missed";
        }
        this.data.jobs = this.data.jobs.filter(
          (j) => j.status === "scheduled" || this.now() - j.at < 30 * day,
        );
        this.flush();
      }
    } catch {
      this.persist = false;
      this.storageError = true;
    }
    if (timer) this.timer = setInterval(() => this.tick(), 5000).unref();
  }
  flush() {
    if (!this.persist) return;
    try {
      const temp = this.file + ".tmp";
      const bytes = this.storage.encryptString(JSON.stringify(this.data));
      fs.writeFileSync(temp, bytes, { mode: 0o600 });
      fs.renameSync(temp, this.file);
    } catch {
      this.storageError = true;
      this.persist = false;
    }
  }
  update() {
    this.flush();
    this.sync?.();
  }
  snapshot() {
    return {
      ...this.data,
      persist: !!this.persist,
      storageError: !!this.storageError,
      suggestions: this.suggestions,
    };
  }
  parse(raw) {
    const task = intent(raw, this.data.routines);
    if (
      task?.op === "remember" &&
      /^actually\b/i.test(raw.trim()) &&
      !this.data.facts.some((f) => f.name === task.name.toLowerCase())
    )
      return;
    if (
      task?.op === "recall" &&
      !this.data.facts.some((f) => f.name === task.name.toLowerCase()) &&
      !/^recall my /i.test(raw)
    )
      return;
    if (task) return { kind: "studio", ...task };
  }
  prefer(t, text) {
    if (
      t?.kind !== "workspace" ||
      /\b(?:brave|edge|chrome|firefox)\b/i.test(text)
    )
      return t;
    const browser = this.data.facts
      .find((f) => f.name === "preferred browser")
      ?.text.toLowerCase();
    if (!browser) return t;
    if (this.platform === "darwin" && browser === "firefox")
      return {
        kind: "clarify",
        message:
          "Firefox grids are unavailable on Mac. Use Chrome, Edge or Brave?",
      };
    return { ...t, browser };
  }
  routine(name) {
    const r = this.data.routines.find((row) => row.name === label(name));
    const t = r && parseCommand(r.text, this.platform);
    if (!t) throw Error("No matching routine. Check saved commands in Tasks.");
    return this.prefer(t, r.text);
  }
  foreground(text) {
    const t = parseCommand(text, this.platform);
    if (!t) throw Error("Use a named app or window layout after “while”.");
    return this.prefer(t, text);
  }
  learn(input) {
    if (!input || input.length > 160 || !parseCommand(input, this.platform))
      return;
    const key = clean(input);
    if (!key || this.data.routines.some((r) => clean(r.text) === key)) return;
    if (this.counts.size >= 40 && !this.counts.has(key))
      this.counts.delete(this.counts.keys().next().value);
    const count = (this.counts.get(key) || 0) + 1;
    this.counts.set(key, count);
    if (count === 2) {
      this.suggestions = [
        input,
        ...this.suggestions.filter((t) => t !== input),
      ].slice(0, 3);
      this.sync?.();
    }
  }
  forget() {
    this.counts.clear();
    this.suggestions = [];
    this.data.facts = [];
    this.data.routines = [];
    this.update();
  }
  interrupt() {
    if (!this.active.size) return;
    for (const job of this.data.jobs) {
      if (!this.active.has(job.id)) continue;
      this.active.get(job.id).abort();
      this.active.delete(job.id);
      job.status = "interrupted";
    }
    this.update();
  }
  close() {
    clearInterval(this.timer);
    this.sync = undefined;
    this.interrupt();
  }
  announce(body) {
    try {
      this.notify?.(body);
    } catch {
      /* Visible in Tasks even when OS notifications are disabled. */
    }
  }
  tick() {
    for (const j of this.data.jobs) {
      if (j.status !== "scheduled" || j.at > this.now()) continue;
      if (this.now() - j.at > 60000) {
        j.status = "missed";
        this.update();
        continue;
      }
      if (j.type === "remind") {
        j.status = "due";
        this.update();
        this.announce(j.text);
      } else if (this.active.size < 3) this.start(j);
    }
  }
  start(job) {
    if (this.active.size >= 3)
      throw Error("Three lookups are running. Wait for one to finish.");
    const controller = new AbortController();
    this.active.set(job.id, controller);
    Object.assign(job, {
      status: "working",
      checked: 0,
      items: [],
      document: null,
      email: null,
    });
    this.update();
    const current = () => this.active.get(job.id) === controller;
    const settled = async () => {
      try {
        const result = await research(
          job.text,
          controller.signal,
          this.request,
          () => {
            job.checked++;
            this.sync?.();
          },
        );
        if (current()) Object.assign(job, result);
      } catch {
        if (current()) job.status = "unavailable";
      } finally {
        if (current()) {
          this.active.delete(job.id);
          job.finished = this.now();
          this.update();
          this.announce(
            job.status === "unavailable"
              ? "No sources returned results. Check Tasks."
              : "Research " + job.status + ". Review the sources in Tasks.",
          );
        }
      }
    };
    controller.settled = settled();
  }
  async command({ op, text, name, id, delay, at, to }) {
    if (
      ["remember", "save", "recall", "deleteFact", "deleteRoutine"].includes(op)
    ) {
      const key = label(name);
      const routine = op === "save" || op === "deleteRoutine";
      const list = routine ? this.data.routines : this.data.facts;
      const i = list.findIndex((f) => f.name === key);
      if (op === "recall")
        return i < 0 ? "I don't have that preference." : list[i].text;
      if (op.startsWith("delete")) {
        if (i < 0) throw Error("No saved item with that name.");
        list.splice(i, 1);
      } else {
        if (i < 0 && list.length >= 40)
          throw Error("Remove a saved item first.");
        text = field(text, 240);
        if (routine) {
          if (!parseCommand(text, this.platform))
            throw Error(
              "Use a named app, layout or a sequence of safe window commands.",
            );
          if (
            /^(?:stop|cancel|pause|resume|send|exit|quit|remember|run|search|click|open|delete|type|forget|research|save|close|undo|mat|don't)\b/i.test(
              key,
            ) ||
            local(key, "auto", this.platform) ||
            planRequest(key, this.platform) ||
            desktopRequest(key, this.platform)
          )
            throw Error("Choose a phrase that is not already a command.");
          this.suggestions = this.suggestions.filter(
            (t) => clean(t) !== clean(text),
          );
        } else if (
          key === "preferred browser" &&
          !/^(?:chrome|brave|edge|firefox)$/i.test(text)
        )
          throw Error("Choose Chrome, Brave, Edge or Firefox.");
        list.splice(i < 0 ? list.length : i, 1, {
          name: key,
          text,
          updated: this.now(),
        });
      }
      this.update();
      return op.startsWith("delete")
        ? "Removed."
        : "Saved " + key + (this.persist ? "." : " for this session.");
    }
    if (op === "research" || op === "remind") {
      text = field(text);
      if (this.data.jobs.length >= 24)
        throw Error("Remove an older task first.");
      const now = this.now();
      if (delay !== undefined) at = now + delay;
      if (
        at != null &&
        (!Number.isSafeInteger(at) || at <= now || at - now > 366 * day)
      )
        throw Error("Choose a future time within one year.");
      if (!at && op === "remind") throw Error("Choose a reminder time.");
      if (!at && this.active.size >= 3)
        throw Error("Three lookups are running. Wait for one to finish.");
      const job = {
        id: randomUUID(),
        type: op,
        text,
        at: at || now,
        status: "scheduled",
        items: [],
      };
      this.data.jobs.unshift(job);
      if (!at) this.start(job);
      else this.update();
      return !at
        ? "Research started. Check Tasks for sources."
        : "Scheduled in Tasks. Keep Jiwa open.";
    }
    if (op === "help") return "Check the examples in Tasks. No action taken.";
    if (op === "clear") {
      this.forget();
      return "Preferences and routines cleared.";
    }
    const job = id
      ? this.data.jobs.find((j) => j.id === id)
      : this.data.jobs.find((j) => j.type === "research");
    if (!job) throw Error("Select a task in Tasks.");
    if (job.saving) throw Error("Wait for the current file to finish saving.");
    if (op === "remove") {
      this.active.get(job.id)?.abort();
      this.active.delete(job.id);
      this.data.jobs = this.data.jobs.filter((j) => j !== job);
    } else if (
      op === "retry" &&
      job.type === "research" &&
      ["interrupted", "missed", "unavailable", "partial"].includes(job.status)
    ) {
      this.start(job);
      return "Research restarted.";
    } else if (
      ["ready", "partial"].includes(job.status) &&
      ["draft", "report", "slides"].includes(op)
    ) {
      job.saving = true;
      try {
        const directory = this.documents();
        if (op === "draft") job.email = (await draft(directory, job, to)).name;
        else {
          job.document = await save(
            directory,
            report(job, op === "slides"),
            op,
          );
          job.email = null;
        }
      } finally {
        delete job.saving;
      }
      this.update();
      return op === "draft"
        ? "Unsent email draft saved to Documents."
        : "Saved to Documents.";
    } else throw Error("This action is unavailable for that task.");
    this.update();
    return "Task removed.";
  }
}
module.exports = { Studio, parseCommand, intent };
