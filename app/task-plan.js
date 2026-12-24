const { declinedAction, local } = require("./commands");
const { desktopRequest, clean, join } = require("./desktop-voice");
const { workspace } = require("./workspace");
const { semantic } = require("./evidence");

const ordinalWords = [
  "first|1st|pehla|pehle|पहला|पहले",
  "second|2nd|dusra|doosra|dusre|doosre|दूसरा|दूसरे",
  "third|3rd|teesra|teesre|तीसरा|तीसरे",
  "fourth|4th|chautha|chauthe|चौथा|चौथे",
  "fifth|5th|paanchva|पांचवां",
  "last|aakhri|आखिरी",
];
function ordinalTarget(text) {
  const m =
    /^(?:click (?:on )?(?:the )?(\S+) (?:([\p{L}\p{M}0-9 -]{1,40}) )?(button|tab|link|checkbox|field)|(\S+) (?:([\p{L}\p{M}0-9 -]{1,40}) )?(button|tab|link|checkbox|field|बटन|टैब|लिंक) (?:par|pe|पर|पे) (?:click|क्लिक)(?: karo| kar do| करो| कर दो)?)$/u.exec(
      text,
    );
  if (!m) return;
  const index = ordinalWords.findIndex((group) =>
    group.split("|").includes(m[1] || m[4]),
  );
  if (index < 0) return;
  const filter = m[2] || m[5];
  if (
    filter &&
    /(?:^| )(?:and|or|aur|ya|और|या|mat|nahi|not|except|instead)(?: |$)/u.test(
      filter,
    )
  )
    return;
  const name = m[3] || m[6],
    role = { बटन: "button", टैब: "tab", लिंक: "link" }[name] || name;
  return {
    kind: "target",
    gesture: "click",
    label: [m[1] || m[4], filter, role].filter(Boolean).join(" "),
    filter,
    ordinal: index === 5 ? -1 : index,
    role,
  };
}
const allowed = new Set([
  "open",
  "snap_left",
  "snap_right",
  "maximize_window",
  "minimize_window",
  "restore_window",
  "scroll",
  "save_screenshot",
]);
function specific(text, platform) {
  const video =
    /^(?:play (?:the )?(\S+) video|(\S+) video (?:chalao|chala do|play karo))$/u.exec(
      text,
    );
  if (video) {
    const word = video[1] || video[2],
      idx = ordinalWords.findIndex((group) => group.split("|").includes(word));
    if (idx >= 0)
      return {
        kind: "target",
        gesture: "click",
        label: word + " video",
        role: "link",
        video: true,
        ordinal: idx === 5 ? -1 : idx,
      };
  }
  const toggle =
    /^(?:(turn on|turn off|enable|disable) (?:the )?(.+?)|(.+?) (?:ko )?(on|off) (?:kar do|karo|कर दो))$/u.exec(
      text,
    );
  if (toggle && !join.test(text)) {
    const label = (toggle[2] || toggle[3]).replace(/ (?:switch|checkbox)$/, "");
    if (label.length <= 64)
      return {
        kind: "target",
        gesture: "click",
        label,
        desired: ["turn on", "enable", "on"].includes(toggle[1] || toggle[4]),
      };
  }
  const basic = desktopRequest(text, platform);
  if (basic?.kind === "target") {
    const aliases = {
      "gear icon": "settings",
      "settings icon": "settings",
      "magnifying glass": "search",
      "search icon": "search",
      "three dots": "more options",
    };
    if (Object.hasOwn(aliases, basic.label))
      return { ...basic, label: aliases[basic.label], alias: true };
    if (semantic(basic.label)) return { ...basic, goal: true };
  }
}
function part(text, platform) {
  const direct =
    workspace(text, platform) ||
    ordinalTarget(text) ||
    specific(text, platform) ||
    desktopRequest(text, platform);
  if (direct) return direct;
  const step = local(text, "auto", platform);
  if (allowed.has(step?.action)) return { kind: "local", step };
}
function planRequest(input, platform = process.platform) {
  if (
    !["win32", "darwin"].includes(platform) ||
    typeof input !== "string" ||
    input.length > 640
  )
    return;
  const text = clean(input);
  if (
    !text ||
    declinedAction(text) ||
    /^(?:type|write|dictate|search|likho|लिखो|search for) |["“”\n]/u.test(text)
  )
    return;
  if (
    /^(?:what did i (?:ask|say)(?: last| before)?|last request|pichli command|maine kya (?:bola|poocha) tha|मैंने क्या कहा था)$/u.test(
      text,
    )
  )
    return { kind: "recall" };
  if (
    /^(?:last (?:answer|reply)|what was your last (?:answer|reply)|pichla jawab|पिछला जवाब)$/u.test(
      text,
    )
  )
    return { kind: "answer" };
  if (
    /^(?:repeat (?:the )?(?:last |previous )?layout|wahi layout (?:lagao|laga do)|वही लेआउट लगा दो)$/u.test(
      text,
    )
  )
    return { kind: "repeat_layout" };
  if (
    /^(?:open (?:the )?(?:previous|last|same) app|wahi app (?:kholo|khol do)|वही ऐप खोलो)$/u.test(
      text,
    )
  )
    return { kind: "previous_app" };
  if (
    /^(?:resume (?:the )?(?:last )?(?:plan|task)|baaki (?:kaam )?(?:karo|kar do)|बाकी काम करो)$/u.test(
      text,
    )
  )
    return { kind: "resume" };
  const divider =
    /(?:,?\s+(?:and then|then|aur phir|aur fir|phir|fir|uske baad|iske baad|उसके बाद|और फिर|फिर)\s+|;\s*)/u;
  if (!divider.test(text)) {
    const direct =
      workspace(text, platform) ||
      ordinalTarget(text) ||
      specific(text, platform);
    if (direct) return direct;
    if (!join.test(text) || desktopRequest(text, platform)) return;
  }
  let parts = text.split(divider);
  if (parts.length === 1) {
    parts = text.split(join);
    const list =
      /^(?:open|launch) /.test(text) || / (?:kholo|khol do|खोलो)$/u.test(text);
    if (list) {
      const apps = parts.map((p) =>
        part(
          "open " +
            p
              .replace(/^(?:open|launch) /, "")
              .replace(/ (?:kholo|khol do|खोलो)$/u, ""),
          platform,
        ),
      );
      if (apps.every((t) => t?.step?.action === "open")) return build(apps);
    }
  }
  if (parts.length < 2 || parts.some((p) => !p.trim())) return;
  const steps = parts.map((p) => part(p.trim(), platform));
  if (steps.every((t) => t && t.kind !== "clarify")) return build(steps);
}
function build(steps) {
  if (steps.length > 8)
    return {
      kind: "clarify",
      message: "Which eight steps should I do first?",
    };
  return { kind: "plan", steps };
}
function heading(task) {
  if (task.kind === "local")
    return (
      task.step.action.replaceAll("_", " ") +
      " " +
      (task.step.text || "")
    ).trim();
  if (task.kind === "target")
    return task.gesture.replace("_", " ") + " · " + task.label;
  if (task.kind === "workspace")
    return "Arrange " + task.slots.map((s) => s.site || s.app).join(", ");
  return task.kind.replaceAll("_", " ");
}
function uncertain(message) {
  return (
    !message ||
    /[?]|couldn't|could not|no visible|^paused|^cancelled|^stopped at|^incomplete|^name a different|^the target moved|instead of|not confirmed|unverified/i.test(
      message,
    )
  );
}
// Only user-initiated resumption of idempotent steps is supported. A click,
// tab creation, screenshot or site launch may already have taken effect.
function resumable(task) {
  return (
    task.kind === "layout" ||
    (task.kind === "local" &&
      [
        "snap_left",
        "snap_right",
        "maximize_window",
        "restore_window",
        "minimize_window",
      ].includes(task.step.action) &&
      task.step.text !== "active")
  );
}
module.exports = { planRequest, heading, uncertain, resumable };
