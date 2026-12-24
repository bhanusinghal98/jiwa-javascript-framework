// Words for an approval. They come from what this computer can see: the action,
// the control's own name, the app in front and the exact text. The AI's own
// account of its plan never appears here.

// Show line breaks and hidden characters, so nothing in the text is invisible.
function visible(text) {
  return String(text)
    .replace(/\r\n?|\n/g, "↵\n")
    .replace(/\t/g, "⇥")
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}ᅟᅠㅤﾠ]/gu, (c, i, all) => {
      if (c === "\n") return c;
      // Emoji are often several characters joined by an invisible one.
      if (c === "‍" && /\p{Extended_Pictographic}️?$/u.test(all.slice(0, i)))
        return c;
      return (
        "[U+" +
        c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0") +
        "]"
      );
    });
}
const macKeys = {
  primary: "⌘",
  meta: "⌘",
  ctrl: "⌃",
  alt: "⌥",
  shift: "⇧",
  enter: "Return",
  backspace: "Delete",
  delete: "Forward Delete",
};
const otherKeys = { primary: "Ctrl", meta: "Win", enter: "Enter" };
function keyNames(chord, platform = process.platform) {
  const mac = platform === "darwin";
  const names = mac ? macKeys : otherKeys;
  return chord
    .split("+")
    .map((key) => names[key] || key[0].toUpperCase() + key.slice(1))
    .join(mac ? " " : " + ");
}

const verbs = {
  click: "Click “{name}”?",
  double_click: "Double-click “{name}”?",
  right_click: "Right-click “{name}”?",
};
function question(
  { step, item, kind, app, words = "", hand },
  tr,
  { voice = false, keys = "", platform = process.platform } = {},
) {
  const { action } = step;
  const click = action.includes("click");
  const name = item && (item.number ? item.number + " · " : "") + item.name;
  const where = app?.name || "";
  let title;
  let details = "";
  let no = "Cancel";
  const pressing = () =>
    tr(
      where
        ? "Opensky will press {keys} in {app}."
        : "Opensky will press {keys}.",
      {
        keys: keyNames(step.text, platform),
        app: where,
      },
    );
  const clicking = () =>
    tr(
      where
        ? "Opensky will click “{name}” in {app}."
        : "Opensky will click “{name}”.",
      { name, app: where },
    );
  // What the click, key or text does, in the plainest terms we have.
  const effect = () => {
    if (action === "type") return "“" + visible(step.text) + "”";
    if (action === "press") return pressing();
    if (name) return clicking();
    return tr(
      "Opensky can’t read what this button does. Check the picture first.",
    );
  };
  if (action === "close_tab") {
    title = "Close browser tabs (" + step.text + ")?";
    details = "Check for unsaved work. Jiwa will click the tab close button.";
  } else if (action === "close_window") {
    title = "Close the " + step.text + " window?";
    details = "Check for unsaved work. Jiwa will not force quit.";
  } else if (action === "save_screenshot") {
    title = "Save a screenshot?";
    details =
      "Save the primary screen as a PNG in " +
      (step.text === "choose"
        ? "a folder you choose"
        : step.text || "Pictures / Jiwa") +
      ".";
  } else if (kind === "pay") {
    title = tr("Pay for this?");
    details = effect();
    no = "Don’t pay";
  } else if (kind === "delete") {
    title = tr("Delete this?");
    details = effect();
    no = "Keep it";
  } else if (kind === "send") {
    title = tr("Send this?");
    details =
      words && action !== "type" ? "“" + visible(words) + "”" : effect();
    if (words && action !== "type") details += "\n" + effect();
    no = "Don’t send";
  } else if (kind === "run") {
    title = tr("Run this command?");
    details = action === "type" ? effect() : words ? visible(words) : effect();
    no = "Don’t run";
  } else if (kind === "move") {
    title = tr("Move or rename this?");
    details = effect();
  } else if (action === "record") {
    title = tr("Record your screen for {seconds} seconds?", {
      seconds: step.seconds,
    });
    details = tr(
      platform === "darwin"
        ? "Video only, no sound. It saves to your Movies folder."
        : "Video only, no sound. It saves to your Videos folder.",
    );
  } else if (action === "copy_region") {
    title = tr("Copy a picture of your screen?");
    details = tr("It replaces what’s on your clipboard.");
  } else if (action === "type") {
    title = tr("Type this?");
    details = effect();
  } else if (action === "press") {
    title = tr("Press {keys}?", { keys: keyNames(step.text, platform) });
    details = where ? tr("In {app}.", { app: where }) : "";
  } else if (name) {
    title = tr(verbs[action], { name });
    details =
      kind === "agree"
        ? tr("This can give access or accept terms.")
        : where && tr("In {app}.", { app: where });
  } else {
    title = tr("Click here?");
    details = effect();
  }
  no = tr(no);
  const spoken = voice && !hand;
  const how = hand
    ? keys
      ? tr("Click Allow or press {keys}. Voice can’t approve this.", { keys })
      : tr("Click Allow to continue. Voice can’t approve this.")
    : spoken
      ? tr("Say “Allow” or “{no}”", { no })
      : keys && tr("{keys} allows. Esc cancels.", { keys });
  return { title, details, no, yes: tr("Allow"), how, spoken, click };
}
module.exports = { question, visible, keyNames };
