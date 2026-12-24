const { spawn, execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { targetName, join } = require("./desktop-voice");

const sites = {
  blank: "about:blank",
  youtube: "https://www.youtube.com/",
  gmail: "https://mail.google.com/",
  maps: "https://maps.google.com/",
  drive: "https://drive.google.com/",
  docs: "https://docs.google.com/",
  calendar: "https://calendar.google.com/",
  github: "https://github.com/",
  google: "https://www.google.com/",
  chatgpt: "https://chatgpt.com/",
  gemini: "https://gemini.google.com/",
  "spotify web": "https://open.spotify.com/",
  whatsapp: "https://web.whatsapp.com/",
  meet: "https://meet.google.com/",
  sheets: "https://sheets.google.com/",
  news: "https://news.google.com/",
  linkedin: "https://www.linkedin.com/",
};
const aliases = new Map(
  Object.entries({
    "you tube": "youtube",
    यूट्यूब: "youtube",
    जीमेल: "gmail",
    "g mail": "gmail",
    "google maps": "maps",
    "google drive": "drive",
    "google calendar": "calendar",
    "google meet": "meet",
    "google docs": "docs",
    "google sheets": "sheets",
    "chat gpt": "chatgpt",
    "git hub": "github",
    "whatsapp web": "whatsapp",
    "google news": "news",
    "chrome window": "blank",
    browser: "blank",
    "blank window": "blank",
  }),
);
function slot(value, platform) {
  const scoped =
    /^(.+?) (?:in|on|using) (?:google |microsoft )?(chrome|brave|edge|firefox)$/.exec(
      value.trim(),
    );
  if (scoped) {
    const name = scoped[1]
      .replace(/^(?:open |launch )/, "")
      .replace(/^the /, "");
    const site = aliases.get(name) || name;
    if (Object.hasOwn(sites, site)) return { site, browser: scoped[2] };
    return;
  }
  const name = value
    .trim()
    .replace(/^(?:open |launch )/, "")
    .replace(/^the /, "")
    .replace(/ (?:website|site|ko|को)$/u, "");
  const site = aliases.get(name) || name;
  if (Object.hasOwn(sites, site)) return { site };
  const app = targetName(name, platform);
  if (app) return { app };
}
const corners = ["top left", "top right", "bottom left", "bottom right"];
const counts = new Map(
  [
    "two do दो",
    "three teen तीन",
    "four chaar char चार",
    "five paanch panch पांच पाँच",
    "six chhe che छह छः",
    "seven saat सात",
    "eight aath आठ",
    "nine nau नौ",
  ].flatMap((line, i) => line.split(" ").map((word) => [word, i + 2])),
);
function workspace(text, platform) {
  if (
    /(?:^|[\s,])(?:don't|do not|never|no|not|mat|nahi|nahin|मत|नहीं)(?:\s|$)/iu.test(
      text,
    )
  )
    return;
  let monitor;
  text = text
    .replace(
      / (?:on )?(?:monitor|display|screen) ([1-9])(?: pe| par)?$/,
      (_, n) => {
        monitor = Number(n);
        return "";
      },
    )
    .replace(/\b(?:side-by-side|saath saath|sath sath)\b/g, "side by side")
    .replace(/\b(top|bottom)-(left|right)\b/g, "$1 $2");
  let browser = "chrome";
  const swap = /^swap (.+?) (?:with|and|aur) (.+)$/.exec(text);
  if (swap && !monitor) {
    const who = slot(swap[1], platform),
      other = slot(swap[2], platform);
    if (who && other && !who.browser && !other.browser)
      return { kind: "reposition", who, other };
  }
  const browserTags = text.match(
    / (?:using|in|on) (?:google |microsoft )?(chrome|brave|edge|firefox)\b/g,
  );
  if (!browserTags || browserTags.length === 1)
    text = text.replace(
      / (?:using|in|on) (?:google |microsoft )?(chrome|brave|edge|firefox)$/,
      (_, name) => {
        browser = name;
        return "";
      },
    );
  const split =
    /^split (?:my |the )?screen (?:into|in) (\S+)(?: (?:parts|windows))?$/.exec(
      text,
    );
  if (split) text = "open " + split[1] + " browser windows";
  text = text.replace(
    /^(?:(open|launch|show) )?(\S+) (?:new )?(?:google |microsoft )?(chrome|brave|edge|firefox) (?:browser )?windows?(?= |,|$)/u,
    (all, verb, n, key) => {
      if (!counts.has(n) && !/^\d+$/.test(n)) return all;
      browser = key;
      return (verb ? verb + " " : "") + n + " browser windows";
    },
  );
  if (
    platform === "darwin" &&
    (browser === "firefox" ||
      browserTags?.some((tag) => tag.endsWith("firefox"))) &&
    /^(open|launch|show|split|layout|tile|arrange|put) /.test(text) &&
    (/windows?|browsers?|grid|side by side/.test(text) || join.test(text))
  )
    return {
      kind: "clarify",
      message:
        "Firefox grid creation is unavailable on Mac. Use Chrome, Edge or Brave?",
    };
  const reposition =
    /^(?:move |put |swap )?(.+?) (?:ko |to |on )?(?:the )?(top left|top right|bottom left|bottom right|left|right)(?: corner| side)?(?: pe| par| mein)?(?: laga do| rakho| bhejo)?$/.exec(
      text,
    );
  if (
    reposition &&
    !monitor &&
    (/^(move|put|swap) /.test(text) || /(laga do|rakho|bhejo)$/.test(text))
  ) {
    const who = slot(reposition[1], platform);
    if (who && (who.site || corners.includes(reposition[2])))
      return { kind: "reposition", who, position: reposition[2] };
  }
  const setup =
    /^(?:open|launch|arrange|put|tile|show|split|layout) | (?:grid|side by side|split screen|kholo|khol do|laga do|rakho|open karo|खोलो|लगा दो)(?: |$)/u.test(
      text,
    );
  if (!setup) return;
  const body = text
    .replace(/^(?:open|launch|arrange|put|tile|show|split|layout) /, "")
    .replace(
      / (?:laga do|lagao|rakho|kholo|khol do|open karo|खोलो|लगा दो)$/u,
      "",
    )
    .replace(
      / (?:in (?:a |the )?)?(?:2x2 )?(?:grid|side by side|split screen)(?: mein| me| में)?$/u,
      "",
    )
    .replace(/ (?:ko|को)$/u, "")
    .trim();
  const counted =
    /^(\S+) (?:new )?(?:browser windows?|browsers?|chrome windows?|chrome browsers?|विंडो)(?:[, :]+(?:with )?(.+))?$/u.exec(
      body,
    );
  const count =
    counted &&
    (counts.get(counted[1]) ||
      (/^\d+$/.test(counted[1]) ? Number(counted[1]) : undefined));
  if (counted && count === undefined) return;
  if (counted && (count < 2 || count > 9))
    return {
      kind: "clarify",
      message: "How many windows between two and nine?",
    };
  if (count && !counted[2])
    return {
      kind: "workspace",
      browser,
      slots: Array.from({ length: count }, () => ({ site: "blank" })),
      monitor,
    };
  const list = counted?.[2] || body;
  const markers = [
    ...list.matchAll(/\b(top left|top right|bottom left|bottom right)\b/g),
  ];
  let slots;
  if (markers.length === 4 && markers[0].index === 0) {
    slots = Array(4).fill(null);
    for (const [i, m] of markers.entries()) {
      const name = list
        .slice(m.index + m[0].length, markers[i + 1]?.index)
        .replace(/^[ :]+(?:mein |pe |par )?|[, ]+(?:and |aur )?$/g, "");
      slots[corners.indexOf(m[1])] = slot(name, platform);
    }
  } else {
    const parts = list.split(join);
    if (parts.length < 2 || parts.length > 9) return;
    const labeled = parts.map((p) =>
      /^(.+?) (?:ko |on |to )?(?:the )?(left|right|top left|top right|bottom left|bottom right)(?: side| corner)?(?: mein| pe| par)?$/.exec(
        p,
      ),
    );
    if (labeled.some(Boolean)) {
      const order =
        parts.length === 2
          ? ["left", "right"]
          : parts.length === 4
            ? corners
            : [];
      if (
        !order.length ||
        !order.every((k) => labeled.some((m) => m?.[2] === k))
      )
        return;
      slots = order.map((k) =>
        slot(labeled.find((m) => m?.[2] === k)[1], platform),
      );
    } else slots = parts.map((p) => slot(p, platform));
  }
  // A Chrome slot alongside sites needs a distinct window even when the
  // browser was initially closed.
  if (slots.some((s) => s?.site))
    slots = slots.map((s) => (s?.app === "chrome" ? { site: "blank" } : s));
  if (
    !slots.every(Boolean) ||
    (!slots.some((s) => s.site) &&
      !count &&
      !markers.length &&
      !list.includes("top left"))
  )
    return;
  const apps = slots.filter((s) => s.app).map((s) => s.app);
  if ((count && count !== slots.length) || new Set(apps).size !== apps.length)
    return {
      kind: "clarify",
      message: "Which different apps or sites should go in each position?",
    };
  return { kind: "workspace", slots, monitor, browser };
}
async function openSite(site, browser = "chrome") {
  if (!Object.hasOwn(sites, site)) throw Error("Unknown workspace site.");
  const url = sites[site];
  if (!["chrome", "brave", "edge", "firefox"].includes(browser))
    throw Error("Unsupported browser.");
  if (process.platform === "darwin") return macSite(url, browser);
  if (browser !== "chrome")
    return require("./windows-apps").openWindowsApp(browser, {
      browserURL: url,
    });
  await new Promise((ok, fail) => {
    const child = spawn(require("./jiwa").chrome(), ["--new-window", url], {
      stdio: "ignore",
      detached: true,
      windowsHide: false,
    });
    child.once("error", fail);
    child.once("spawn", () => {
      child.unref();
      ok();
    });
  });
}
// Observe window identity, never a guessed foreground window. A slow browser
// is polled, not launched twice. Ignore transient splash screens.
async function siteWindow(
  site,
  { group, check, launchSite = openSite, delay = sleep },
  browser = "chrome",
) {
  await check();
  const before = new Set((await group(browser)).map((e) => e.id));
  await check();
  const bound = await launchSite(site, browser);
  if (bound) {
    await check();
    return bound;
  }
  let last;
  for (let n = 0; n < 40; n++) {
    await delay(175);
    await check();
    const added = (await group(browser)).filter((e) => !before.has(e.id));
    if (added.length > 1)
      throw Error("Several browser windows opened. Please check the layout.");
    if (added.length && last === added[0].id) return added[0];
    last = added[0]?.id;
  }
  throw Error(
    "Could not identify the new " +
      browser +
      " window. Check the browser before trying again.",
  );
}
function reposition(previous, request) {
  const { names, entries, flip } = previous;
  const key = request.who.site || request.who.app;
  const i = names?.indexOf(key) ?? -1;
  const labels =
    entries.length === 2
      ? ["left", "right"]
      : entries.length === 3
        ? ["left", "top right", "bottom right"]
        : corners;
  let dest = labels
    .map((label) =>
      flip
        ? label.replace(/right|left/, (s) => (s === "left" ? "right" : "left"))
        : label,
    )
    .indexOf(request.position);
  if (request.other) {
    const key2 = request.other.site || request.other.app;
    dest = names?.indexOf(key2) ?? -1;
    if (dest === i || dest !== names?.lastIndexOf(key2)) dest = -1;
  } else if (entries.length > 4) {
    const end = entries.length - 1;
    const base = end - (end % 3);
    const first = request.position.startsWith("top ") ? 0 : base;
    const last = first === 0 ? 2 : end;
    dest = corners.includes(request.position)
      ? request.position.endsWith("left") !== !!flip
        ? first
        : last
      : -1;
  }
  if (i < 0 || i !== names.lastIndexOf(key) || dest < 0)
    throw Error(
      "Name one window and an available position in the last layout.",
    );
  const order = entries.map((_, j) => j);
  [order[i], order[dest]] = [dest, i];
  return {
    entries: order.map((j) => entries[j]),
    names: order.map((j) => names[j]),
  };
}
module.exports = { workspace, siteWindow, reposition };

// Chrome page titles change while loading. The browser's own window id
// remains stable across navigation and across identical blank pages.
async function macSite(url, browser) {
  const appName = {
    chrome: "Google Chrome",
    edge: "Microsoft Edge",
    brave: "Brave Browser",
  }[browser];
  if (!appName) throw Error("Choose Chrome, Edge or Brave for this layout.");
  const run = async (script, ...args) => {
    const { stdout } = await promisify(execFile)(
      "/usr/bin/osascript",
      [
        "-l",
        "JavaScript",
        "-e",
        script.replace(
          'Application("Google Chrome")',
          "Application(" + JSON.stringify(appName) + ")",
        ),
        ...args.map(String),
      ],
      { timeout: 10000 },
    );
    return JSON.parse(stdout.trim());
  };
  const opened = await run(
    'function run(a){var app=Application("Google Chrome");var w=app.Window();app.windows.push(w);w.activeTab.url=a[0];return JSON.stringify({id:w.id()})}',
    url,
  );
  if (!Number.isSafeInteger(opened.id))
    throw Error("Could not bind Chrome window.");
  const control =
    'function run(a){var app=Application("Google Chrome");if(!app.running()) throw Error("Chrome closed");var w=app.windows.byId(Number(a[0]));if(!w.exists())throw Error("Window closed");if(a.length>1){w.bounds=JSON.parse(a[1]);delay(0.12)}return JSON.stringify(w.bounds())}';
  const read = () => run(control, opened.id);
  const move = (box) => run(control, opened.id, JSON.stringify(box));
  return {
    id: browser + ":" + opened.id,
    save: read,
    measure: read,
    move,
    async restore(box) {
      if (!require("./window-control").atPlacement(await move(box), box))
        throw Error("Could not verify the restored window.");
    },
  };
}
