const $ = (id) => document.getElementById(id),
  all = (q) => document.querySelectorAll(q);
const icons = {
  tasks: "M4 6l2 2 4-4M4 16l2 2 4-4M13 6h8M13 16h8",
  home: "M3 10 12 3 21 10V21H15V14H9V21H3Z",
  mic: "M9 6a3 3 0 0 1 6 0v5a3 3 0 0 1-6 0ZM5 10a7 7 0 0 0 14 0M12 17v4",
  link: "M9 14l6-6M7 10l-2 2a5 5 0 0 0 7 7l2-2M10 7l2-2a5 5 0 0 1 7 7l-2 2",
  clock: "M3 12a9 9 0 1 0 18 0 9 9 0 1 0-18 0M12 7v5l4 2",
  float: "M2 5h20v14H2ZM11 11h8v5h-8Z",
  settings:
    "M3 7h4m4 0h10M3 17h10m4 0h4M7 7a2 2 0 1 0 4 0 2 2 0 1 0-4 0M13 17a2 2 0 1 0 4 0 2 2 0 1 0-4 0",
  arrow: "M12 20V4M5 11l7-7 7 7",
};
for (const i of all("[data-icon]"))
  i.innerHTML =
    '<svg viewBox="0 0 24 24"><path d="' + icons[i.dataset.icon] + '"/></svg>';
for (let i = 0; i < 5; i++) $("wave").append(document.createElement("b"));
let modeChosen = false;
let current = {},
  heard = "",
  toastTimer,
  lab = false,
  dictating = false;
const stopMicCheck = microphoneCheck(
  $("checkMic"),
  $("micLevel"),
  $("micResult"),
);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) stopMicCheck();
});
window.addEventListener("pagehide", () => stopMicCheck());
function tab(id) {
  if (id !== "voice") stopMicCheck();
  for (const s of all("section")) s.hidden = s.id !== id;
  for (const b of all("nav button"))
    b.classList.toggle("selected", b.dataset.tab === id);
}
function toast(msg) {
  $("toast").hidden = false;
  $("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 4500);
}
function mode() {
  const live = $("mode").value === "live";
  $("modeInfo").textContent = live
    ? "Say “Hey Jiwa, open Chrome” for a shortcut. For AI, say “Hey Jiwa” and wait for Listening. Your provider can receive audio and primary screen images. Charges may apply."
    : "Only the listed commands run. No cloud audio. After 30 seconds of silence, say Hey Jiwa again.";
}
function paintUpdate(d) {
  const { phase, version, percent } = d.update || {};
  const button = $("upgrade");
  const labels = {
    checking: "Checking…",
    available: "Install & restart",
    downloading: "Downloading " + percent + "%",
    installing: "Restarting…",
    waiting: "Restart to update",
    manual: "View release ↗",
    retry: "Retry install",
    offline: "Retry check",
  };
  const label = labels[phase] || "Check for updates";
  const downloading = phase === "downloading";
  const box = $("updates");
  box.dataset.phase = phase || "idle";
  button.setAttribute("aria-label", label);
  button.disabled = ["checking", "downloading", "installing"].includes(phase);
  button.classList.toggle("new", !!version && !button.disabled);
  const titles = {
    current: "Up to date",
    offline: "Could not connect",
    retry: "Update failed",
    waiting: "Ready to restart",
    available: "Update available",
    manual: "Manual update",
    checking: "Checking for updates…",
    installing: "Restarting Jiwa…",
    downloading: "Downloading update",
  };
  const hints = {
    available: "Click to install and restart Jiwa.",
    current: "Click to check again.",
    waiting: "End your session, then click to restart.",
    downloading:
      "Jiwa will restart after the download unless a session is active.",
    offline: "Check your connection and click to retry.",
    retry: "Click to retry the installation.",
    manual: "Click to open the release page.",
  };
  $("release").textContent = titles[phase] || label;
  $("updatePercent").textContent = downloading ? percent + "%" : "";
  $("updateBar").hidden = !downloading;
  $("updateBar").value = percent || 0;
  $("updateHint").textContent =
    "Jiwa " +
    (version || d.version) +
    (hints[phase] ? " · " + hints[phase] : "");
  $("daily").checked = d.daily && d.packaged;
  $("daily").parentElement.hidden = !d.packaged;
}
$("upgrade").onclick = () => {
  const version = current?.update?.version;
  return version ? action("install", version) : action("scan");
};
$("daily").onchange = () => action("daily", $("daily").checked);
function paint(d) {
  paintUpdate(d);
  if (d.studio) paintTasks(d.studio);
  const plan = d.planProgress;
  $("taskPlan").hidden = !plan;
  if (plan) {
    $("planIndex").textContent =
      (plan.stopped
        ? "Stopped · Confirmed "
        : plan.running
          ? "Step "
          : "Done · ") +
      (plan.stopped ? plan.completed : plan.index) +
      " / " +
      plan.total;
    $("planAction").textContent = plan.title;
    $("planBar").max = plan.total;
    $("planBar").value = plan.completed ?? plan.index - 1;
    $("taskPlan").dataset.phase = plan.stopped
      ? "stopped"
      : plan.running
        ? "working"
        : "complete";
  }
  $("routine").checked = d.review === "never";
  $("routine").disabled = !!d.active;
  $("spaceCard").hidden = !d.spaceSupported;
  $("macBarHint").hidden = d.macBarShortcut === undefined;
  if (d.macBarShortcut !== undefined)
    $("macBarHint").textContent = d.macBarShortcut
      ? "Control + Space (⌃ Space) shows or hides the floating bar. Double Space works separately."
      : "Control + Space is busy. Check Keyboard Shortcuts → Input Sources in macOS, then restart Jiwa. " +
        (d.shortcut
          ? "Current shortcut · " + d.shortcut
          : "Use Floating bar in the sidebar.");
  $("desktopCard").hidden = d.provider === "minicpm";
  $("pointerCard").hidden = d.smartMouse === undefined;
  for (const id of [
    "spaceShortcuts",
    "shareDesktop",
    "smartMouse",
    "rememberChats",
  ]) {
    $(id).disabled = !!d.active;
    $(id).checked = !!d[id];
  }
  $("rememberChats").disabled = !!d.active || !d.canRemember;
  $("forgetMemory").disabled = !!d.active;
  $("memoryInfo").textContent =
    (d.canRemember ? "" : "Device encryption unavailable. Session only. ") +
    (d.memoryCount || 0) +
    " / 16 entries · Try “What did I ask last?”";
  $("chooseFile").disabled = !!d.active;
  $("forgetFile").disabled = !!d.active;
  $("showFile").disabled = !!d.active;
  $("showFile").hidden = $("forgetFile").hidden = !d.taskFile;
  $("taskFile").textContent =
    d.taskFile ||
    "Saved screenshots and chosen files appear here until you clear them or quit.";
  $("routineInfo").textContent =
    d.review === "never"
      ? "Hands-free is on. Screenshot-only matches still require confirmation. Press Esc to stop."
      : "Jiwa asks before some actions. Press Esc to stop.";
  $("analyticsCard").hidden = !d.analyticsSupported;
  $("analytics").checked = !!d.analyticsEnabled;
  current = d;
  const names = {
    gemini: "Gemini Live",
    api: "OpenAI Realtime",
    openai: "OpenAI",
    chatgpt: "ChatGPT via Codex",
    google: "Google Gemini",
    routerlive: "Gemini via OpenRouter",
    custom: "Custom endpoint",
    local: "Local commands",
  };
  $("model").textContent = $("provider").textContent =
    names[d.provider] || d.provider;
  $("detail").textContent = d.configured
    ? (d.model || "Default model") +
      " · " +
      (d.direct
        ? "Direct voice available"
        : "Text and screenshots · Local dictation")
    : "No API key required for built-in commands.";
  $("hotkey").textContent = d.shortcut || "Use the sidebar";
  for (const button of all('[data-op="bar"]')) {
    button.setAttribute("aria-pressed", String(!!d.barVisible));
    button.title = d.barVisible ? "Hide floating bar" : "Show floating bar";
  }
  $("review").textContent =
    "Approvals: " +
    ({
      all: "Clicks & keys",
      clicks: "Clicks",
      never: "Never (hands-free)",
      matters: "Sensitive actions",
    }[d.review] || "Settings");
  $("hands").hidden = d.review !== "never";
  // Hey Jiwa and local dictation use Windows speech; the Freefall test needs
  // the developer's Python environment.
  for (const el of all("[data-windows]")) el.hidden = d.windows === false;
  $("demo").hidden = !d.lab;
  if (typeof d.sound === "boolean") $("sound").checked = d.sound;
  // With a live voice model, Hey Jiwa should start the AI by default.
  if (
    !modeChosen &&
    d.direct &&
    $("mode").value !== "live" &&
    d.wake === "off"
  ) {
    $("mode").value = "live";
    mode();
  }
  for (const b of all("[data-theme]"))
    b.classList.toggle("selected", d.theme === b.dataset.theme);
  if (d.kind === "lab") lab = true;
  if (d.kind === "dictating") dictating = true;
  if (["stop", "error", "done", "dictated"].includes(d.kind)) {
    lab = false;
    dictating = false;
  }
  const wake = d.wake !== "off",
    listening = d.voice || dictating || d.wake === "awake";
  const occupied = !!(d.active || wake || listening || d.startingMic);
  if (occupied) stopMicCheck();
  $("checkMic").disabled = occupied;
  $("checkMic").title = occupied
    ? "Stop listening and finish the current task first."
    : "";
  $("chatAudioOption").hidden = d.provider !== "chatgpt";
  $("chatAudio").disabled = occupied;
  $("chatAudio").checked = !!d.chatAudio;
  $("chatAudioHint").textContent =
    d.voiceEnabled === false
      ? "Enable Voice in Settings first."
      : d.chatAudio
        ? "Voice requests send audio and screen images to ChatGPT. Jiwa selects an audio-capable model for the mic."
        : "Direct audio is off. Turning it on sends microphone audio to ChatGPT during voice requests." +
          (d.packagedSpeech
            ? ""
            : " This build has no bundled Whisper. You can still type.");
  $("privacy").textContent = d.startingMic
    ? "Mic starting"
    : d.muted
      ? "Mic muted · Tap Space to unmute"
      : listening
        ? "Mic on · Listening"
        : wake
          ? "Mic on · Hey Jiwa"
          : "Mic off";
  $("privacy").classList.toggle("on", wake || listening);
  $("state").textContent = d.startingMic
    ? "Starting voice…"
    : d.muted
      ? "Muted"
      : lab
        ? "Testing Freefall"
        : listening
          ? "Listening…"
          : d.active
            ? "Working…"
            : wake
              ? "Say “Hey Jiwa”"
              : "What can I do for you?";
  // Parking the bar to capture a frame triggers a visibility sync. Keep the
  // live transcript through that repaint, and clear it with the turn.
  if (
    !d.voice ||
    d.muted ||
    [
      "reply",
      "done",
      "missed",
      "paused",
      "stop",
      "error",
      "ended",
      "notice",
    ].includes(d.kind)
  )
    heard = "";
  else if (d.kind === "heard") heard = d.text;
  $("hint").textContent = d.startingMic
    ? "Wait for Listening before speaking."
    : d.muted
      ? "Nothing you say reaches the AI. Tap Space once to unmute."
      : lab
        ? "Scripted offline session"
        : d.voice
          ? "Voice and screen sharing active"
          : dictating
            ? "Speak one English command."
            : d.wake === "awake"
              ? "Try “open calculator” or “scroll down”."
              : wake
                ? d.wake === "armed"
                  ? "Wake to start AI voice and screen sharing."
                  : "Follow up within 30 seconds without repeating Hey Jiwa."
                : "Type a command or use the microphone.";
  $("wave").classList.toggle("active", !!(listening || d.active || lab));
  const micModel =
    d.provider === "chatgpt" &&
    d.direct &&
    (d.chatAudioModels?.includes(d.model) ? d.model : d.chatAudioModels?.[0]);
  $("mic").title = micModel
    ? "Start voice and share screen with " + micModel
    : d.direct
      ? "Start AI voice and share screen"
      : "Dictate one English command";
  if (micModel && micModel !== d.model)
    $("detail").textContent = "Text: " + d.model + " · Voice: " + micModel;
  for (const b of all("[data-start]"))
    b.textContent = wake ? "Turn off Hey Jiwa" : "Enable “Hey Jiwa”";
  $("mode").disabled = wake;
  $("liveReplies").checked = d.liveReplies !== false;
  if (heard) $("hint").textContent = "Heard · " + heard;
  if (d.kind === "heard") return;
  if (d.kind === "dictating" && d.text.startsWith("Say your"))
    $("hint").textContent = d.text;
  if (d.text) {
    const row = document.createElement("div"),
      time = document.createElement("time");
    row.textContent = d.text;
    row.className = d.kind;
    time.textContent = new Date().toLocaleTimeString("en-GB");
    row.append(time);
    $("feed").prepend(row);
    if ($("feed").children.length > 60) $("feed").lastChild.remove();
    $("latest").textContent = d.text + "  ›";
    if (d.kind === "error" || d.text.startsWith("Try open")) toast(d.text);
  }
}
async function action(op, data) {
  if (op !== "state") stopMicCheck();
  try {
    const d = await pilot.send(op, data);
    if (typeof d === "string") {
      toast(d);
      return false;
    }
    if (d) paint(d);
    return true;
  } catch {
    toast("Could not complete that action. Check Settings.");
    return false;
  }
}
pilot.watch(paint);
$("chatAudio").onchange = async () => {
  if (!(await action("chatAudio", $("chatAudio").checked)))
    await action("state");
};
$("routine").onchange = async () => {
  await action("routine", $("routine").checked);
  await action("state");
};
for (const id of ["chooseFile", "showFile", "forgetFile"])
  $(id).onclick = () => action(id);
$("analytics").onchange = async () => {
  const box = $("analytics");
  box.disabled = true;
  try {
    if (!(await action("analytics", box.checked))) await action("state");
  } finally {
    box.checked = !!current.analyticsEnabled;
    box.disabled = false;
  }
};
pilot.transcript((s) => {
  tab("home");
  $("prompt").value = s;
  $("prompt").focus();
});
for (const b of all("[data-tab]")) b.onclick = () => tab(b.dataset.tab);
for (const b of all("[data-op]")) b.onclick = () => action(b.dataset.op);
for (const b of all("[data-theme]"))
  b.onclick = () => action("theme", b.dataset.theme);
for (const b of all("[data-text]"))
  b.onclick = () => {
    $("prompt").value = b.dataset.text;
    $("prompt").focus();
  };
const dialog = document.querySelector("dialog");
for (const b of all("[data-start]"))
  b.onclick = () => {
    if (current.wake !== "off") return action("stop");
    if ($("mode").value === "live" && !current.direct) {
      toast("Select a direct voice model first.");
      tab("models");
      return;
    }
    $("consent").textContent =
      $("mode").value === "live"
        ? "Windows listens locally. Hey Jiwa followed by a listed shortcut runs it automatically. Nearby voices can trigger actions. Hey Jiwa alone starts sharing microphone audio and the primary display with your AI provider. Usage may cost money."
        : "Your mic stays on locally until Stop. After “Hey Jiwa”, recognized app and navigation commands run automatically. Nearby voices can trigger actions. Say “go to sleep” for standby.";
    dialog.showModal();
  };
$("cancel").onclick = () => dialog.close();
$("allow").onclick = () => {
  dialog.close();
  tab("home");
  action("wake", $("mode").value);
};
$("mode").onchange = () => {
  modeChosen = true;
  mode();
};
$("sound").onchange = () => action("sound", $("sound").checked);
mode();
$("speak").onchange = () => action("speak", $("speak").checked);
$("forgetMemory").onclick = async () => {
  if (await action("forgetMemory"))
    toast("Conversation memory, routines and preferences cleared.");
};
for (const id of [
  "spaceShortcuts",
  "shareDesktop",
  "smartMouse",
  "rememberChats",
])
  $(id).onchange = async () => {
    if (!(await action(id, $(id).checked))) $(id).checked = !!current[id];
  };
$("liveReplies").onchange = () =>
  action("liveReplies", $("liveReplies").checked);
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText("http://localhost:11434/v1");
    toast("Copied http://localhost:11434/v1");
  } catch {
    toast("http://localhost:11434/v1");
  }
};
$("clear").onclick = () => {
  $("feed").replaceChildren();
  $("latest").textContent = "View activity";
};
document.querySelector("form").onsubmit = async (e) => {
  e.preventDefault();
  const v = $("prompt").value;
  if (v.trim() && (await action("send", v)) && $("prompt").value === v)
    $("prompt").value = "";
};
document.onkeydown = (e) => {
  if (e.key === "Escape" && !dialog.open) action("stop");
};
const studioAction = (op, data = {}) => action("studio", { op, ...data });
function jobHint() {
  const reminder = $("jobKind").value === "remind";
  $("jobTopic").placeholder = reminder
    ? "What should I remind you about?"
    : "What should I look up?";
  $("taskHelp").textContent = reminder
    ? "Choose a local time. Keep Jiwa open for notifications."
    : "Only the topic goes to Wikipedia and Wikidata. Leave the time blank to start now. Keep Jiwa open for scheduled tasks.";
  $("jobAdd").textContent = reminder
    ? "Set reminder"
    : $("jobAt").value
      ? "Schedule"
      : "Research now";
}
$("jobKind").onchange = $("jobAt").oninput = jobHint;
jobHint();
$("jobAdd").onclick = async () => {
  const when = $("jobAt").value;
  const at = when ? new Date(when).getTime() : undefined;
  if (when && !Number.isFinite(at)) return toast("Choose a valid time.");
  if (
    await studioAction($("jobKind").value, { text: $("jobTopic").value, at })
  ) {
    $("jobAt").value = $("jobTopic").value = "";
    jobHint();
  }
};
for (const [button, op, name, text] of [
  ["savePhrase", "save", "phrase", "steps"],
  ["saveFact", "remember", "factKey", "factText"],
]) {
  $(button).onclick = async () => {
    if (await studioAction(op, { name: $(name).value, text: $(text).value }))
      $(name).value = $(text).value = "";
  };
}
function node(parent, tag, text, style) {
  const el = document.createElement(tag);
  if (style) el.className = style;
  if (text) el.textContent = text;
  parent.append(el);
  return el;
}
function control(parent, title, fn) {
  const btn = node(parent, "button", title);
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      await fn();
    } finally {
      btn.disabled = false;
    }
  };
}
function renderJob(el, j) {
  const { id, status } = j;
  const expanded = el.querySelector("details")?.open;
  el.replaceChildren();
  const line = node(el, "div", "", "workRow");
  node(line, "b", j.text);
  node(
    line,
    "span",
    status === "working" ? "Checking sources · " + j.checked + "/2" : status,
    "jobState",
  );
  node(
    el,
    "small",
    (j.type === "remind" ? "Reminder" : "Research") +
      " · " +
      new Date(j.at).toLocaleString(),
  );
  if (j.items.length) {
    const details = node(el, "details");
    details.open = !!expanded;
    node(details, "summary", j.items.length + " source excerpts");
    for (const item of j.items) {
      node(details, "b", item.title + " · " + item.source);
      node(details, "p", item.body);
      node(details, "small", item.url);
    }
  }
  const buttons = node(el, "div", "", "workRow");
  if (["ready", "partial"].includes(status)) {
    control(buttons, "Save report", () => studioAction("report", { id }));
    control(buttons, "Save slides", () => studioAction("slides", { id }));
  }
  if (
    j.type === "research" &&
    ["partial", "unavailable", "interrupted", "missed"].includes(status)
  )
    control(buttons, "Try again", () => studioAction("retry", { id }));
  control(
    buttons,
    ["working", "scheduled"].includes(status) ? "Cancel" : "Remove",
    () => studioAction("remove", { id }),
  );
  if (j.document) {
    node(el, "p", "Saved in Documents · " + j.document.name);
    const row = node(el, "div", "", "workRow");
    const to = node(row, "input");
    to.type = "email";
    to.placeholder = "Recipient for attached file";
    to.setAttribute("aria-label", "Email recipient");
    control(row, "Save email draft", () =>
      studioAction("draft", { id, to: to.value.trim() }),
    );
    node(
      el,
      "small",
      j.email
        ? "Unsent in Documents · " + j.email
        : "Saves an unsent .eml file in Documents. Review it in your mail app.",
    );
  }
}
let savedKey;
function paintTasks(data) {
  const { jobs, routines, facts, suggestions } = data;
  $("taskStorage").textContent = data.storageError
    ? "Device storage unavailable. New changes only last for this session."
    : data.persist
      ? "Saved on this device with encryption. Exported files in Documents are separate."
      : "Session only. Device encryption unavailable.";
  const count = jobs.filter((j) =>
    ["working", "due", "missed", "interrupted"].includes(j.status),
  ).length;
  $("taskCount").hidden = !count;
  $("taskCount").textContent = count;
  // Repaint individual jobs. Other tasks may finish while a recipient is being typed.
  const list = $("jobList");
  for (const el of Array.from(list.children))
    if (!jobs.some((j) => j.id === el.dataset.job)) el.remove();
  jobs.forEach((job, i) => {
    let el = list.children[i];
    if (el?.dataset.job !== job.id) {
      el = document.createElement("div");
      el.dataset.job = job.id;
      list.insertBefore(el, list.children[i] || null);
    }
    const key = [job.status, job.checked, job.document?.name, job.email].join(
      "/",
    );
    if (el.dataset.key !== key) {
      renderJob(el, job);
      el.dataset.key = key;
    }
  });
  const key = JSON.stringify([routines, facts, suggestions]);
  if (key === savedKey) return;
  savedKey = key;
  $("suggested").replaceChildren();
  for (const text of suggestions)
    control($("suggested"), "Use repeated command · " + text, () => {
      $("steps").value = text;
      $("phrase").focus();
    });
  for (const [container, items, routine] of [
    ["savedPhrases", routines, true],
    ["savedFacts", facts, false],
  ]) {
    const area = $(container);
    area.replaceChildren();
    for (const { name, text } of items) {
      const row = node(area, "div", "", "workRow savedRow");
      const title = node(row, "div");
      node(title, "b", name);
      node(title, "p", text);
      if (routine)
        control(row, "Run", () => action("send", "run routine " + name));
      control(row, "Edit", () => {
        $(routine ? "phrase" : "factKey").value = name;
        $(routine ? "steps" : "factText").value = text;
        $(routine ? "steps" : "factText").focus();
      });
      control(row, "Remove", () =>
        studioAction(routine ? "deleteRoutine" : "deleteFact", { name }),
      );
    }
  }
}
action("state");
