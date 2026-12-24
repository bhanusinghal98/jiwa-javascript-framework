const { setTimeout: wait } = require("node:timers/promises");

const browsers = {
  chrome: ["chrome.exe", "com.google.chrome"],
  edge: ["msedge.exe", "com.microsoft.edgemac"],
  brave: ["brave.exe", "com.brave.browser"],
  firefox: ["firefox.exe", "org.mozilla.firefox"],
  safari: ["com.apple.safari"],
};
function browserName(id) {
  return Object.keys(browsers).find((name) =>
    browsers[name].includes(id?.toLowerCase()),
  );
}

function validateTab(step) {
  step.text ??= "current";
  if (
    typeof step.text !== "string" ||
    !/^(?:current|others|all|left|right|last|(?:index|count):[1-9]\d{0,2}|title:[^\p{C}]{1,100})$/u.test(
      step.text,
    ) ||
    (step.browser !== undefined && !Object.hasOwn(browsers, step.browser))
  )
    throw Error("Invalid browser tab target");
}

function tabCommand(input) {
  let text = input
    .replace(/।$/, "")
    .replace(/टैब्स/gu, "tabs")
    .replace(/टैब/gu, "tab")
    .replace(/^(?:ab |अब |bhai )/u, "");
  if (!/\btabs?\b/.test(text)) return;
  if (text.startsWith("close ")) text = text.slice(6);
  else {
    const end =
      / (?:ko |को )?(?:(?:band|bandh|close)(?: karo| kar ?(?:de|do|dena)| kar)?|(?:बंद|क्लोज़?)(?: करो| कर ?(?:दो|दे|दीजिए))?)$/u;
    if (!end.test(text)) return;
    text = text.replace(end, "");
  }
  text = text
    .replace(/^(?:the |my )/, "")
    .replace(
      /^(?:all|sare|saare|sab|sabhi|सारे|सभी) (chrome|क्रोम|edge|firefox|brave|safari) (tabs?)$/u,
      "$1 all $2",
    )
    .replace(/^(?:google chrome|(?:गूगल )?क्रोम) /u, "chrome ");
  const match =
    /^(chrome|edge|brave|safari|firefox|browser) (?:(?:ka|ki|ke|mein|me|का|की|के|में) )?/u.exec(
      text,
    );
  if (match) text = text.slice(match[0].length);
  const action = (target) => ({
    action: "close_tab",
    text: target,
    ...(match && match[1] !== "browser" ? { browser: match[1] } : {}),
  });
  if (
    /^(?:this |current |active |ye |yeh |is |abhi wala |ye wala |yeh wala |ये |ये वाला |यह |इस |करंट )?tab$/u.test(
      text,
    )
  )
    return action("current");
  if (
    /^(?:all(?: the| my| open)?|sab|sabhi|saare|sare|saari|sari|सारे|सभी|सब) tabs?$/u.test(
      text,
    )
  )
    return action("all");
  if (
    /^(?:all other|other|baaki(?: ke| sab| saare)?|baki(?: ke| sab| sare)?|बाकी(?: के| सब| सारे)?) tabs?$/u.test(
      text,
    )
  )
    return action("others");
  const side =
    /^(?:tabs (?:to (?:the )?)?(left|right)|(left|right)(?: side)?(?: ke| wale)? tabs)$/.exec(
      text,
    );
  if (side) return action(side[1] || side[2]);
  if (/^(?:last|aakhri|akhri|आखिरी) tab$/u.test(text)) return action("last");
  const number =
    /^(?:tab (?:number )?([1-9]\d{0,2})|([1-9]\d{0,2})(?:st|nd|rd|th) tab)$/.exec(
      text,
    );
  if (number) return action("index:" + (number[1] || number[2]));
  const ordinal =
    /^(first|second|third|pehla|dusra|teesra|पहला|दूसरा|तीसरा) tab$/u.exec(text);
  if (ordinal)
    return action(
      "index:" +
        (1 +
          ([
            "first",
            "second",
            "third",
            "pehla",
            "dusra",
            "teesra",
            "पहला",
            "दूसरा",
            "तीसरा",
          ].indexOf(ordinal[1]) %
            3)),
    );
  const count =
    /^([1-9]\d{0,2}|one|two|three|four|five|do|teen|chaar|paanch|दो|तीन|चार|पाँच) tabs?$/u.exec(
      text,
    );
  if (count)
    return action(
      "count:" +
        ({
          one: 1,
          two: 2,
          three: 3,
          four: 4,
          five: 5,
          do: 2,
          teen: 3,
          chaar: 4,
          paanch: 5,
          दो: 2,
          तीन: 3,
          चार: 4,
          पाँच: 5,
        }[count[1]] || count[1]),
    );
  const title = /^([\p{L}\p{M}\d.-]{2,70})(?: wala| वाला)? tab$/u.exec(text);
  if (
    title &&
    !/^(?:not|mat|other|next|previous|left|right|all|any|every|no|मत)$/.test(
      title[1],
    )
  )
    return action("title:" + title[1]);
}

function targets(tabs, query) {
  const i = tabs.findIndex((t) => t.selected);
  if (
    tabs.filter((t) => t.selected).length !== 1 ||
    new Set(tabs.map((t) => t.id)).size !== tabs.length
  )
    throw Error("Can't identify the active browser tab.");
  if (query === "current") return [tabs[i]];
  if (query === "last") return tabs.slice(-1);
  if (query === "left") return tabs.slice(0, i).reverse();
  if (query === "right") return tabs.slice(i + 1).reverse();
  const others = [...tabs.slice(i + 1), ...tabs.slice(0, i).reverse()];
  if (query === "others") return others;
  if (query === "all") return [...others, tabs[i]];
  const n = Number(query.split(":")[1]);
  if (query.startsWith("count:") && n <= tabs.length)
    return [...tabs.slice(i), ...tabs.slice(0, i).reverse()].slice(0, n);
  if (query.startsWith("index:") && n <= tabs.length) return [tabs[n - 1]];
  if (query.startsWith("title:")) {
    const name = query.slice(6).trim().toLowerCase();
    const matches = tabs.filter(
      (t) => name && t.name.toLowerCase().includes(name),
    );
    if (matches.length === 1) return matches;
    if (matches.length > 1)
      throw Error("Multiple matching tabs. Specify a tab number.");
  }
  throw Error("Requested browser tab not found.");
}

// Freeze the requested IDs, never their coordinates. If the strip changes
// during a move, re-read before input. Never repeat an unconfirmed click.
async function closeTabs(
  step,
  { reader, check, move, click, windowClosed, progress },
) {
  validateTab(step);
  async function read(id, header) {
    await check();
    const view = await reader.read(id, header);
    await check();
    if (!view?.tabs?.length)
      throw Error("Show the browser tab bar and try again.");
    return view;
  }
  let view = await read();
  const window = view.window;
  const plan = targets(view.tabs, step.text);
  let done = 0;
  for (const tab of plan) {
    progress?.(done + 1, plan.length);
    let selected = false;
    let closed = false;
    for (let attempt = 0; attempt < 10 && !closed; attempt++) {
      const item = view.tabs.find((t) => t.id === tab.id);
      if (
        view.window !== window ||
        !item ||
        (step.text === "current" && !item.selected)
      )
        throw Error("Browser tabs changed. Stopped.");
      const header = !item.close;
      const point = item.close || item.header;
      if (!point || (header && (selected || item.selected)))
        throw Error("This tab has no visible close button.");
      await move(point);
      const probe = await read(tab.id, header);
      const fresh = probe.tabs.find((t) => t.id === tab.id);
      const now = header ? fresh?.header : fresh?.close;
      if (probe.window !== window || !fresh || fresh.selected !== item.selected)
        throw Error("Browser tab changed. Stopped.");
      if (!now || point.some((v, i) => v !== now[i])) {
        await wait(45);
        view = await read();
        continue;
      }
      await check();
      await click(point);
      const last = probe.tabs.length === 1;
      for (let retry = 0; retry < 10; retry++) {
        await wait(retry === 0 ? 65 : 90);
        if (last && !header && windowClosed?.()) {
          closed = true;
          break;
        }
        view = await read();
        if (view.window !== window)
          throw Error("Browser window changed. Stopped.");
        const current = view.tabs.find((t) => t.id === tab.id);
        if (!header && !current) {
          if (
            view.tabs.length !== probe.tabs.length - 1 ||
            view.tabs.some((row) => !probe.tabs.some((t) => t.id === row.id))
          )
            throw Error("Browser tabs changed unexpectedly. Stopped.");
          closed = true;
          break;
        }
        if (header && current?.selected) {
          selected = true;
          break;
        }
      }
      if (header ? !selected : !closed)
        throw Error("Check the browser for unsaved work. Click not repeated.");
    }
    if (!closed) throw Error("Could not verify the tab close button.");
    done++;
  }
  return "Closed " + done + (done === 1 ? " tab" : " tabs");
}

// A foreground browser, a hit-tested + control and a new selected tab
// are three independent checks. Never try a second click after input.
async function openTab({ reader, check, move, click, delay = wait }) {
  const read = async (probe) => {
    await check();
    const view = await reader.read(probe);
    await check();
    return view;
  };
  let before;
  for (let attempt = 0; attempt < 5; attempt++) {
    const view = await read("new-tab");
    if (
      view?.tabs?.length &&
      view.newTab?.length === 2 &&
      view.newTab.every(Number.isInteger)
    ) {
      before = view;
      break;
    }
    await delay(100);
  }
  if (!before)
    throw Error(
      "I couldn't find the browser's New tab button. Show the tab bar and try again.",
    );
  const ids = new Set(before.tabs.map((t) => t.id));
  if (ids.size !== before.tabs.length || !before.window)
    throw Error("Could not identify the browser tabs.");
  for (let i = 0; i < 3; i++) {
    const point = before.newTab;
    await move(point);
    const probe = await read("new-tab");
    if (
      probe?.window !== before.window ||
      probe.tabs?.length !== ids.size ||
      probe.tabs.some((t) => !ids.has(t.id)) ||
      !probe.newTab
    )
      throw Error("The tab bar changed before the click.");
    if (point.some((v, n) => v !== probe.newTab[n])) {
      before = probe;
      continue;
    }
    await check();
    await click(point);
    for (let retry = 0; retry < 12; retry++) {
      await delay(retry === 0 ? 65 : 100);
      const after = await read();
      if (!after) continue;
      if (after.window !== before.window) break;
      const rows = after.tabs || [];
      const fresh = rows.filter((t) => !ids.has(t.id));
      if (
        rows.length === ids.size + 1 &&
        fresh.length === 1 &&
        fresh[0].selected &&
        rows.filter((t) => t.selected).length === 1 &&
        new Set(rows.map((t) => t.id)).size === rows.length
      )
        return "New tab opened";
    }
    throw Error(
      "I clicked New tab once but couldn't verify a new tab. Check the browser.",
    );
  }
  throw Error("The New tab button kept moving. No click sent.");
}

async function moveTabPointer(from, to, check, move) {
  const distance = Math.hypot(to.x - from.x, to.y - from.y);
  const frames = Math.max(1, Math.min(7, Math.ceil(distance / 100)));
  for (let i = 1; i <= frames; i++) {
    if (i > 1) await wait(9);
    await check();
    const t = 1 - (1 - i / frames) ** 2;
    move({
      x: Math.round(from.x + (to.x - from.x) * t),
      y: Math.round(from.y + (to.y - from.y) * t),
    });
  }
}
module.exports = {
  openTab,
  browserName,
  tabCommand,
  validateTab,
  targets,
  closeTabs,
  moveTabPointer,
};
