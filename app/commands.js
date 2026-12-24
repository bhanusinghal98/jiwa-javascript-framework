const { quickCommand } = require("./languages");
const { splitCommand } = require("./jiwa-commands");
const { shortcut } = require("./shortcuts");
const { tabCommand, validateTab } = require("./browser-tabs");
const { windowsApps, isWindowsApp } = require("./windows-apps");
const windows = require("./window-control");
const { fileActions, validateFile } = require("./task-files");
const folders = ["desktop", "downloads", "documents", "pictures", "videos"];
const programs = {
  calendar: ["Calendar", "outlookcal:"],
  mail: ["Mail", "mailto:"],
  calculator: ["Calculator", "calc.exe"],
  notes: ["Notes", "notepad.exe"],
  files: ["Finder", "explorer.exe"],
  browser: ["Safari", "https://www.google.com"],
  settings: ["System Settings", "ms-settings:"],
  music: ["Music", "spotify:"],
  camera: ["Photo Booth", "microsoft.windows.camera:"],
  spotify: ["Spotify", "spotify:"],
  chrome: ["Google Chrome", "chrome.exe"],
  slack: ["Slack", "slack:"],
  textedit: ["TextEdit", "notepad.exe"],
  notepad: ["TextEdit", "notepad.exe"],
};
const appNames = [...Object.keys(programs), ...folders];
if (process.platform === "win32") appNames.push(...windowsApps);
// Names models often use for the same programs.
const aliases = {
  safari: "browser",
  "web browser": "browser",
  "default browser": "browser",
  "google chrome": "chrome",
  "microsoft edge": "edge",
  "microsoft word": "word",
  "microsoft excel": "excel",
  "microsoft teams": "teams",
  "visual studio code": "vscode",
  "android studio": "androidstudio",
  "एंड्रॉयड स्टूडियो": "androidstudio",
  "एंड्रॉइड स्टूडियो": "androidstudio",
  "एंड्राइड स्टूडियो": "androidstudio",
  "एंड्रॉयड studio": "androidstudio",
  "android स्टूडियो": "androidstudio",
  "vs code": "vscode",
  "vs-code": "vscode",
  "v s code": "vscode",
  "वी एस कोड": "vscode",
  "वीएस कोड": "vscode",
  "vs कोड": "vscode",
  "वी एस code": "vscode",
  "विजुअल स्टूडियो कोड": "vscode",
  "command prompt": "cmd",
  commandprompt: "cmd",
  "windows command prompt": "cmd",
  "command promt": "cmd",
  "c m d": "cmd",
  "cmd.exe": "cmd",
  "कमांड प्रॉम्प्ट": "cmd",
  "कमांड प्रॉम्पट": "cmd",
  "कमांड प्रॉम्ट": "cmd",
  "कमांड प्रॉम्प": "cmd",
  "कमांड प्रोम्प्ट": "cmd",
  सीएमडी: "cmd",
  "सी एम डी": "cmd",
  "ms paint": "paint",
  mspaint: "paint",
  "paint.exe": "paint",
  "mspaint.exe": "paint",
  "microsoft paint": "paint",
  पेंट: "paint",
  पेन्ट: "paint",
  "एम एस पेंट": "paint",
  "एमएस पेंट": "paint",
  "windows terminal": "terminal",
  टर्मिनल: "terminal",
  "power shell": "powershell",
  "windows powershell": "powershell",
  "task manager": "taskmanager",
  "snipping tool": "snippingtool",
  "power point": "powerpoint",
  "microsoft powerpoint": "powerpoint",
  "microsoft outlook": "outlook",
  "mozilla firefox": "firefox",
  "brave browser": "brave",
  "vlc media player": "vlc",
  नोटपैड: "notepad",
  "फाइल एक्सप्लोरर": "files",
  "फ़ाइल एक्सप्लोरर": "files",
  क्रोम: "chrome",
  कैलकुलेटर: "calculator",
  सेटिंग्स: "settings",
  finder: "files",
  "file explorer": "files",
  "system settings": "settings",
  "system preferences": "settings",
  "photo booth": "camera",
  "apple music": "music",
};
// "Chrome", "Google Chrome.app" and "Safari" mean listed programs.
function appName(text) {
  const name = text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    .replace(/\.app$/, "");
  return Object.hasOwn(aliases, name) ? aliases[name] : name;
}
// Every desktop driver accepts these chords.
const chordPattern =
  "(?:(?:primary|ctrl|alt|shift|meta)\\s*\\+\\s*){0,4}(?:[a-z0-9,./=[\\]-]|space|enter|tab|escape|backspace|delete|home|end|left|right|up|down|pageup|pagedown)";
const chordOnly = new RegExp("^" + chordPattern + "$", "i");
// Models and people spell the same keys many ways. Map every alias onto a
// canonical chord the drivers and chordPattern already accept.
const aliasKeys = {
  control: "ctrl",
  ctl: "ctrl",
  cmd: "primary",
  command: "primary",
  win: "meta",
  windows: "meta",
  super: "meta",
  os: "meta",
  gui: "meta",
  option: "alt",
  opt: "alt",
  return: "enter",
  cr: "enter",
  esc: "escape",
  del: "delete",
  bs: "backspace",
  spacebar: "space",
  "space bar": "space",
  arrowup: "up",
  arrow_up: "up",
  "arrow up": "up",
  arrowdown: "down",
  arrow_down: "down",
  "arrow down": "down",
  arrowleft: "left",
  arrow_left: "left",
  "arrow left": "left",
  arrowright: "right",
  arrow_right: "right",
  "arrow right": "right",
  pgup: "pageup",
  page_up: "pageup",
  "page up": "pageup",
  prior: "pageup",
  pgdn: "pagedown",
  page_down: "pagedown",
  "page down": "pagedown",
  next: "pagedown",
  equal: "=",
  equals: "=",
  minus: "-",
  dash: "-",
  hyphen: "-",
  comma: ",",
  period: ".",
  dot: ".",
  slash: "/",
  forwardslash: "/",
  bracketleft: "[",
  leftbracket: "[",
  bracketright: "]",
  rightbracket: "]",
};
// Empty components stay in the result so chordOnly and the drivers reject
// "+delete", "ctrl++a" and "ctrl+enter+" instead of dropping them. A literal
// plus stays unsupported: unshifted "=" types "=" on a US layout.
function normalizeShortcut(value) {
  return value
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\s*\+\s*/g, "+")
    .split("+")
    .map((part) => (Object.hasOwn(aliasKeys, part) ? aliasKeys[part] : part))
    .join("+");
}

// Workflows also accept these prefixes but their values are case-sensitive.
function withoutCommandPrefix(input) {
  return input
    .replace(/^(?:hey,?\s+)?open\s*sky,?\s+/i, "")
    .replace(/^(?:please,?\s+)?(?:can|could)\s+you\s+/i, "")
    .replace(/^please,?\s+/i, "");
}
function spoken(input) {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[.!?]+$/, "")
    .trim()
    .replace(/\s+/g, " ");
  return withoutCommandPrefix(text).replace(/,? please$/, "");
}
const chineseCommands = (language = "auto") =>
  ["auto", "zh", "zh-Hans", "zh-Hant"].includes(language);
const arrows = { 左: "left", 右: "right", 上: "up", 下: "down" };

// Only use this interpretation when the entire name resolves to an app.
// Otherwise keep the original phrase for shortcuts and localized commands.
function windowsLaunch(text) {
  const clean = text.replace(/।$/u, "");
  const request = clean
    .replace(/\s+/g, " ")
    .replace(
      /^(?:(?:ab|bhai|please|zara|mujhe|mere liye|अब|भाई|ज़रा|मुझे|प्लीज)[, ]+)+/u,
      "",
    )
    .replace(
      /^(?:mere |apne |मेरे |अपने )?(?:system|computer|laptop|pc|सिस्टम|कंप्यूटर|लैपटॉप) (?:mein|me|pe|par|में|पर) /u,
      "",
    )
    .replace(/,? please$/, "");
  const app =
    /^(.+?) (?:ko |को )?(?:kholo|khol ?(?:lo|do|de|dena|dijiye)|(?:open|start|launch) (?:karo|kar ?(?:do|de|lo|dena))|खोलो|खोल ?(?:दो|दे|लो|दीजिए)|खोलिए|ओपन (?:करो|कर ?(?:दो|दे|लो)))$/u.exec(
      request,
    );
  if (app)
    return (
      "open " +
      app[1]
        .replace(/ ऐप$/u, "")
        .replace(/^(?:google chrome|(?:गूगल )?क्रोम)$/u, "chrome")
        .replace(/^कैलकुलेटर$/u, "calculator")
    );
  const start =
    /^(?:open|start|launch|खोलो|ओपन करो) (.+?)(?: on my (?:pc|computer|system|laptop))?$/u.exec(
      request,
    );
  if (start) return "open " + start[1];
  return text;
}
function local(input, language, platform = process.platform) {
  input = require("./jiwa-commands").translateCommand(input, platform);
  const typed = /^type ([\s\S]+)$/i.exec(input.trimStart());
  if (typed && typed[1].trim()) return { action: "type", text: typed[1] };
  const label = /^label ([\s\S]+)$/i.exec(input.trim());
  if (label) return { action: "label", text: label[1], x: 500, y: 400 };
  if (chineseCommands(language)) {
    if (
      /^(?:打开|打開|开启|開啟) *(?:Google +)?Chrome[。！.!]?$/i.test(
        input.trim(),
      )
    )
      return { action: "open", text: "chrome" };
    const arrow = /^按下?向([左右上下])[键鍵][。！.!]?$/.exec(input.trim());
    if (arrow) return { action: "press", text: arrows[arrow[1]] };
  }
  const text = spoken(input);
  // Live dictation often switches scripts within a single Hindi/English
  // command. Accept a complete direction only, never quoted or chained text.
  const wheel =
    /^(?:(?:scroll|स्क्रॉल|स्क्रोल) (down|up|neeche|niche|upar|डाउन|अप|नीचे|ऊपर)|(down|up|neeche|niche|upar|डाउन|अप|नीचे|ऊपर) (?:scroll|स्क्रॉल|स्क्रोल))(?: (?:karo|kar do|kar de|करो|कर दो|कर दे))?$/u.exec(
      text.replace(/[।.!?]+$/u, ""),
    );
  if (wheel)
    return {
      action: "scroll",
      dy: /^(?:up|upar|अप|ऊपर)$/u.test(wheel[1] || wheel[2]) ? -600 : 600,
    };
  if (platform === "win32" || platform === "darwin") {
    const tab = tabCommand(text);
    if (tab) return tab;
  }
  if (
    /^(?:save (?:a |the )?screenshot here|screenshot (?:yahan|yaha|idhar) (?:pe |par )?save (?:karo|kar do|kar de))$/.test(
      text,
    )
  )
    return { action: "save_screenshot", text: "choose" };
  const folder =
    /^(?:save (?:a |the )?screenshot (?:to|in|on) (?:my )?|screenshot (?:leke |le kar |lekar )?)(desktop|downloads|pictures|documents)(?: (?:mein|me|pe|par) save (?:kar do|karo|kar de))?$/.exec(
      text,
    );
  if (folder) return { action: "save_screenshot", text: folder[1] };
  if (
    /^(?:choose a file|select (?:a |this )?file|(?:is |ye |yeh )?file (?:ko )?(?:yahan |yaha )?(?:select|choose) (?:karo|kar lo|kar le|kar do))$/.test(
      text,
    )
  )
    return { action: "select_file" };
  if (
    /^(?:attach (?:the |this )?(?:file|screenshot)|(?:file|screenshot) attach (?:karo|kar do))$/.test(
      text,
    )
  )
    return { action: "attach_file" };
  if (platform !== "linux") {
    const windowStep = windows.windowCommand(text, platform, appName);
    if (windowStep) return windowStep;
  }
  if (
    /^(?:save (?:a |the )?screenshot|take (?:a )?screenshot and save it|screenshot (?:le(?: lo)?(?: aur)? )?save (?:karo|kar do|kar de)|screenshot (?:lo|le lo|le)|स्क्रीनशॉट (?:ले लो|लो|सेव करो))$/u.test(
      text,
    )
  )
    return { action: "save_screenshot" };
  // "Open up Safari", "open the calculator app" and "open my pictures folder".
  const open =
    /^open (?:up )?(?:(?:my|the) )?([\p{L}\p{M}\d .()+&_-]+?)(?: (app|folder))?$/u.exec(
      platform === "win32" ? windowsLaunch(text) : text,
    );
  if (open) {
    const name = appName(open[1]);
    const kind = open[2];
    if (
      (kind !== "app" && folders.includes(name)) ||
      (kind !== "folder" &&
        (Object.hasOwn(programs, name) ||
          (platform === "win32" && isWindowsApp(name))))
    )
      return { action: "open", text: name };
  }
  const step = shortcut(text, platform);
  if (step) return step;
  // Keep punctuation keys (press primary+.) intact and accept key aliases.
  // Normalize and validate each candidate in order: the raw text, then
  // prefixes stripped with the literal period kept, then the spoken form.
  // An invalid candidate falls through, so negations and added actions that
  // merely contain "press ..." stay rejected.
  const key = /^press ([\s\S]+)$/i;
  const spaced = input.trim().replace(/\s+/g, " ");
  for (const candidate of [input.trim(), withoutCommandPrefix(spaced), text]) {
    const chord = key.exec(candidate);
    if (!chord) continue;
    const press = normalizeShortcut(chord[1]);
    if (chordOnly.test(press)) return { action: "press", text: press };
  }
  if (text === "click") return { action: "click" };
  const record = /^record (\d+)(?: seconds?)?$/.exec(text);
  if (record) return { action: "record", seconds: +record[1] };
  return quickCommand(input, language);
}

// Resolve self-corrections only when BOTH halves name an exact supported
// application. Dictated text, filenames and arbitrary model responses stay intact.
function correctedLaunch(input, language, platform = process.platform) {
  const pair = input
    .trim()
    .split(/[,.\s…।]+(?:no|nahi|nahin|नहीं|नही)[,.\s…।]+/iu);
  if (
    pair.length !== 2 ||
    local(pair[0], language, platform)?.action !== "open"
  )
    return input;
  return local(pair[1], language, platform)?.action === "open"
    ? pair[1]
    : input;
}
function declinedAction(input) {
  const words = spoken(input).replace(/^(?:jiwa|bhai|please)[, ]+/, "");
  if (/^(?:type|likho|लिखो|write|dictate)\s/i.test(words)) return false;
  // Inspect the whole request before splitting. Quoted dictation is data.
  const clauses = words.split(
    /(?:^|[,; ]+)(?:type|likho|लिखो|write|dictate)\s/iu,
  )[0];
  if (
    /(?:^|[\s,;])(?:don't|don’t|do not|never|not|mat|nahi|nahin|मत|नहीं)\s+(?:open|launch|start|close|click|play|send|share|post|pay|buy|publish|attach|schedule|remember|research|resume|run|arrange|delete|search|minimi[sz]e|move|split|tile|turn|activate|enable|disable|kholo|karo|kar|chalao|lagao|bhejo|खोलो|करो|भेजो)(?:\s|$)/iu.test(
      clauses,
    )
  )
    return true;
  return (
    /^(?:do not|don['’]?t|never) (?:open|launch|start|click|close|send|delete|type|arrange|tile|move|swap|undo|split|scroll|put|snap|restore)\b/i.test(
      words,
    ) ||
    /(?:^|\s)(?:mat|मत) (?:kholo|khol|karo|kar|click|bhejo|lagao|laga|rakho|scroll|खोलो|खोल|करो|कर|भेजो|क्लिक|लगाओ|लगा|रखो)(?:\s|[।.!?]|$)/iu.test(
      words,
    )
  );
}

// Keep the original casing and wording of the work after a spoken launch.
// Recognition alone does not run anything.
function launchRequest(input, language, platform = process.platform) {
  const [head, remaining] = splitCommand(input);
  const step = local(head, language, platform);
  if (step?.action === "open") return { step, remaining };
}

// Resolve a short follow-up only after a successful local scroll. Never infer
// clicks, target coordinates, or a direction from a model's previous actions.
class LocalCommands {
  constructor(now = () => performance.now()) {
    this.now = now;
  }
  reset() {
    this.previous = null;
  }
  match(input, language = "auto") {
    const step = this.peek(input, language);
    this.reset();
    return step;
  }
  // Checking the length of a speech pause must not consume a follow-up or
  // launch anything. Give dictation, clicks, destructive actions and unknown
  // commands time for a target, a correction or the rest of the sentence.
  complete(input, language) {
    const step = this.peek(input, language);
    return (
      ["scroll", "undo", "swap"].includes(
        require("./desktop-voice").desktopRequest(input)?.kind,
      ) ||
      ["open", "scroll", "snap_left", "snap_right"].includes(step?.action) ||
      (step?.action === "press" &&
        /^(?:primary\+t|ctrl\+(?:shift\+)?tab|pageup|pagedown|left|right|up|down)$/.test(
          step.text,
        ))
    );
  }
  peek(input, language = "auto") {
    const previous = this.previous;
    if (
      previous &&
      this.now() - previous.at < 15000 &&
      (/^(?:a little more|a bit more|scroll a little more|thoda aur|thoda sa aur|aur thoda|थोड़ा और|थोड़ा और)$/u.test(
        spoken(input),
      ) ||
        (chineseCommands(language) &&
          /^(?:再滚动一点|再滾動一點|再捲動一點)[。！？.!?]?$/.test(
            input.trim(),
          )))
    )
      return { action: "scroll", dy: previous.direction * 200 };
    return local(input, language);
  }
  completed(step) {
    if (step.action === "scroll" && step.dy)
      this.previous = { at: this.now(), direction: Math.sign(step.dy) };
  }
}
const actions = [
  "close_tab",
  ...windows.operations,
  ...fileActions,
  "open",
  "focus",
  "move",
  "click",
  "double_click",
  "right_click",
  "scroll",
  "press",
  "type",
  "label",
  "box",
  "line",
  "copy_region",
  "record",
  "wait",
];
const { effects } = require("./controls/cost");
const number = { type: "number", minimum: 0, maximum: 1000 };
const maxSteps = 8;
const tool = {
  type: "function",
  name: "desktop",
  description: `Perform 1–${maxSteps} ordered actions per call, including waits. All positions and dimensions use 0 to 1000 on each axis. Inspect the new screen before the next batch.`,
  parameters: {
    type: "object",
    required: ["steps"],
    properties: {
      steps: {
        type: "array",
        minItems: 1,
        maxItems: maxSteps,
        items: {
          type: "object",
          required: ["action", "effect"],
          properties: {
            action: { type: "string", enum: actions },
            x: number,
            y: number,
            w: number,
            h: number,
            text: {
              type: "string",
              description:
                "For close_tab use current, others, right, left, all, last, index:2, count:3 or title:YouTube. For focus give words of a title from the open windows list. On Windows, open accepts exact installed Start menu names. For window commands use active for this window on Windows, or the requested app name, e.g. paint, androidstudio, or (" +
                Object.keys(windows.apps).join(", ") +
                "). For save_screenshot omit text or use desktop, documents, downloads, pictures or choose. For select_file give a basename or omit it for a picker. For gmail_compose provide one email address. Omit text for attach_file. Otherwise literal typing, label, shortcut or app name: " +
                appNames.join(", "),
            },
            target: {
              type: "string",
              description:
                "For clicks: the visible text or accessible name of the element to click, e.g. Search or Subscribe. Used to land exactly on it.",
            },
            dy: {
              type: "integer",
              description: "Scroll amount. Positive down.",
            },
            seconds: {
              type: "number",
              description: "Recording length, 1–15 seconds",
            },
            effect: {
              type: "string",
              enum: effects,
              description:
                "What this step itself causes. pay: buys, books or orders. delete: removes anything. send: sends, posts, publishes or shares. move: moves or renames files. run: runs a command. agree: accepts terms, installs or grants access. Otherwise none. Jiwa handles any approval itself; never ask the user.",
            },
          },
        },
      },
    },
  },
};
function validate(steps) {
  if (!Array.isArray(steps) || !steps.length || steps.length > maxSteps)
    throw Error(`Expected 1–${maxSteps} actions`);
  for (const s of steps) {
    if (s?.action === "left_click") s.action = "click";
    // Ctrl+F4 is a document/tab command. Only the guarded browser action
    // may handle it, never the general-purpose key driver.
    if (
      s?.action === "press" &&
      typeof s.text === "string" &&
      /^(?:ctrl|primary)\+f4$/.test(normalizeShortcut(s.text))
    ) {
      s.action = "close_tab";
      s.text = "current";
    }
    if (!s || !actions.includes(s.action)) throw Error("Unsupported action");
    const { action: a, x, y, w, h } = s;
    if (a === "close_tab") validateTab(s);
    if (fileActions.includes(a)) validateFile(s);
    if (windows.operations.includes(a)) {
      const target = windows.windowTarget(
        s.text ?? s.target,
        process.platform,
        appName,
      );
      if (!target) throw Error("Unsupported window target");
      s.text = target;
    }
    if (
      ["open", "type", "press", "label"].includes(a) &&
      (typeof s.text !== "string" || !s.text || s.text.length > 5000)
    )
      throw Error("Invalid text");
    // An optional hint for local targeting. Drop anything unusable instead
    // of failing the whole call.
    if (s.target !== undefined) {
      const target =
        typeof s.target === "string"
          ? s.target
              .replace(/[\p{Cc}\p{Cf}]/gu, " ")
              .trim()
              .slice(0, 120)
          : "";
      if (target && a.includes("click")) s.target = target;
      else delete s.target;
    }
    if (a === "focus") {
      const words =
        typeof s.text === "string"
          ? s.text
              .replace(/[\p{Cc}\p{Cf}]/gu, " ")
              .trim()
              .slice(0, 120)
          : "";
      if (!words) throw Error("Invalid window name");
      s.text = words;
    }
    if (a === "open") {
      const name = appName(s.text);
      if (
        !appNames.includes(name) &&
        !(process.platform === "win32" && isWindowsApp(name))
      )
        throw Error("Unsupported app");
      s.text = name;
    }
    if (a === "press") {
      s.text = normalizeShortcut(s.text);
      if (!chordOnly.test(s.text)) throw Error("Unsupported shortcut");
    }
    if (a === "scroll" && (!Number.isInteger(s.dy) || Math.abs(s.dy) > 3000))
      throw Error("Invalid scroll amount");
    if (
      a === "record" &&
      (!Number.isInteger(s.seconds) || s.seconds < 1 || s.seconds > 15)
    )
      throw Error("Record 1–15 seconds");
    if (
      ["move", "label", "line", "box", "copy_region"].includes(a) ||
      x != null ||
      y != null
    ) {
      if (![x, y].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000))
        throw Error("Invalid position");
    }
    if (
      ["box", "line", "copy_region"].includes(a) &&
      (![w, h].every((n) => Number.isFinite(n) && n > 0) ||
        x + w > 1000 ||
        y + h > 1000)
    )
      throw Error("Invalid region");
  }
  return steps;
}
module.exports = {
  appName,
  correctedLaunch,
  declinedAction,
  launchRequest,
  chineseCommands,
  spoken,
  withoutCommandPrefix,
  local,
  normalizeShortcut,
  LocalCommands,
  programs,
  folders,
  validate,
  tool,
  maxSteps,
};
