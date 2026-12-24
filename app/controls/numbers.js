const { chineseCommands, spoken } = require("../commands");
const { hit } = require("./map");

const words =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  );
for (const tens of ["twenty", "thirty", "forty"]) {
  words.push(tens, ...words.slice(1, 10).map((one) => tens + " " + one));
}
const chinese = [..."零一二三四五六七八九"];
for (const tens of ["十", "二十", "三十", "四十"]) {
  chinese.push(tens, ...chinese.slice(1, 10).map((one) => tens + one));
}
const limit = 48;
const lifetime = 20000;

function selection(value, names) {
  const index = /^[1-9]\d?$/.test(value) ? Number(value) : names.indexOf(value);
  return index > 0 && index <= limit ? index : 0;
}

// Zero reserves malformed selections locally. Never guess a target or ask a
// model to interpret an expired number, an extra clause or a partial match.
function numberCommand(input, active = false, language) {
  if (chineseCommands(language)) {
    const phrase = input.trim().replace(/[。！.!]$/, "");
    if (/^(?:显示编号|顯示編號)$/.test(phrase)) return "show";
    if (/^(?:隐藏编号|隱藏編號)$/.test(phrase)) return "hide";
    const pick = /^(?:点击编号|點擊編號) *(.*)$/s.exec(phrase);
    if (pick) return selection(pick[1], chinese);
    if (active && /^(?:点击|點擊)/.test(phrase)) return 0;
  }
  const text = spoken(input);
  if (/^show (?:the )?numbers$/.test(text)) return "show";
  if (/^hide (?:the )?numbers$/.test(text)) return "hide";
  const match = /^click (?:number )?(.+)$/.exec(text);
  if (!match) return active && text === "click" ? 0 : undefined;
  const value = match[1].replaceAll("-", " ");
  const index = selection(value, words);
  if (index) return index;
  if (
    active ||
    /^click (?:number\b|[+\-#]?\d|(?:fifty|sixty|seventy|eighty|ninety)\b)/.test(
      text,
    ) ||
    words.includes(value.split(" ")[0])
  )
    return 0;
}

// Put each number beside its control when there's room, so the name stays
// readable. Otherwise it sits on the control's corner. Only the positions
// (logical pixels) leave the main process.
const half = 14;
function layout(items, { width, height }) {
  const points = [],
    targets = [];
  const ordered = items
    .slice()
    .sort((a, b) => a.top - b.top || a.left - b.left);
  const rects = ordered.map((item) => ({
    left: (item.left * width) / 1000,
    top: (item.top * height) / 1000,
    right: ((item.left + item.w) * width) / 1000,
    bottom: ((item.top + item.h) * height) / 1000,
  }));
  const crowded = (x, y) =>
    points.some((p) => Math.abs(p.x - x) < 33 && Math.abs(p.y - y) < 32);
  const free = ([x, y]) =>
    x >= half + 2 &&
    y >= half + 2 &&
    x <= width - half - 2 &&
    y <= height - half - 2 &&
    !crowded(x, y) &&
    !rects.some(
      (r) =>
        x + half > r.left &&
        x - half < r.right &&
        y + half > r.top &&
        y - half < r.bottom,
    );
  for (const [i, item] of ordered.entries()) {
    if (hit(items, item.x, item.y) !== item) continue;
    const r = rects[i];
    const middle = (r.top + r.bottom) / 2;
    const center = (r.left + r.right) / 2;
    const beside = [
      [r.left - half - 5, middle],
      [r.right + half + 5, middle],
      [center, r.bottom + half + 3],
      [center, r.top - half - 3],
    ].find(free);
    const [x, y] = (
      beside || [
        Math.max(half + 2, Math.min(width - half - 2, r.left)),
        Math.max(half + 2, Math.min(height - half - 2, r.top)),
      ]
    ).map(Math.round);
    if (!beside && crowded(x, y)) continue;
    points.push({ x, y });
    targets.push(item);
    if (targets.length === limit) break;
  }
  return { points, targets };
}

class Numbers {
  constructor({ guard, size, show, hide, click, expire }) {
    Object.assign(this, { guard, size, show, hide, click, expire });
  }
  get active() {
    return !!this.targets;
  }
  clear(keepAccess = false) {
    if (!this.active) return;
    clearTimeout(this.timer);
    this.targets = null;
    this.hide();
    if (!keepAccess) this.guard.access.close();
  }
  async run(command) {
    const { guard } = this;
    if (command === "show") {
      this.clear();
      const { signal } = guard;
      const items = await guard.map();
      if (signal.aborted) return;
      const { points, targets } = layout(items, this.size());
      if (!targets.length)
        return "No supported controls found in the active window.";
      this.targets = targets;
      this.expires = Date.now() + lifetime;
      this.timer = setTimeout(() => {
        this.clear();
        this.expire?.();
      }, lifetime);
      this.show(points);
      return "Say or type “click 1” or “hide numbers”.";
    }
    const item =
      Number.isInteger(command) && Date.now() < this.expires
        ? this.targets?.[command - 1]
        : null;
    if (!item) {
      this.clear();
      return command === "hide"
        ? "Numbers hidden."
        : "No matching number. Try “show numbers”.";
    }
    // Consume the list before awaiting approval. The guard still needs the
    // original native references to check the exact control and window.
    this.clear(true);
    const { signal } = guard;
    await guard.select({ ...item, number: command });
    signal.throwIfAborted();
    await this.click({ action: "click", x: item.x, y: item.y });
    return "Done";
  }
}
module.exports = { Numbers, numberCommand };
