const { LabelPool, matchLabel } = require("./pointing");
const { findLabel, cleanName, hit } = require("./controls/map");
const { semantic } = require("./evidence");
let pool;
function closeVision() {
  pool?.close();
  pool = null;
}
async function locate(image, label, signal) {
  pool ??= new LabelPool({
    timeout: 4400,
    idleMs: 30000,
    raw: true,
    decode: (img) => ({ ...img.getSize(), data: img.toBitmap() }),
  });
  const result = await pool.read(image, signal);
  signal.throwIfAborted();
  return result && matchLabel(result.words, label, result.width, result.height);
}
// One exact line on the entire display, then the same line at double
// resolution inside a small crop. No text or screenshot is written to disk.
async function zoomTarget(frame, label, signal) {
  if (
    typeof frame !== "string" ||
    !frame.startsWith("data:image/") ||
    !cleanName(label) ||
    !/^[a-z][a-z0-9 -]{1,47}$/i.test(label)
  )
    return;
  const image = require("electron").nativeImage.createFromDataURL(frame);
  const { width, height } = image.getSize();
  if (width < 32 || height < 32) return;
  const scale = Math.min(1, Math.sqrt(3900000 / (width * height)));
  const preview =
    scale < 1
      ? image.resize({ width: Math.floor(width * scale), quality: "best" })
      : image;
  const match = await locate(preview, label, signal);
  if (!match) return;
  const cx = (width * match.x) / 1000,
    cy = (height * match.y) / 1000;
  const w = Math.min(760, width),
    h = Math.min(200, height);
  const x = Math.max(0, Math.min(width - w, Math.round(cx - w / 2)));
  const y = Math.max(0, Math.min(height - h, Math.round(cy - h / 2)));
  const crop = image
    .crop({ x, y, width: w, height: h })
    .resize({ width: w * 2, height: h * 2, quality: "best" });
  const fine = await locate(crop, label, signal);
  if (!fine) return;
  const px = x + (fine.x * w) / 1000,
    py = y + (fine.y * h) / 1000;
  if (Math.abs(cx - px) > 9 / scale || Math.abs(cy - py) > 5 / scale) return;
  return {
    x: Math.round((px * 1000) / width),
    y: Math.round((py * 1000) / height),
  };
}
function ordered(items, role) {
  const rows = [];
  for (const c of items
    .filter((c) => c.role === role)
    .sort((a, b) => a.y - b.y || a.x - b.x)) {
    let row = rows.at(-1);
    if (!row || Math.abs(c.y - row[0].y) > Math.min(c.h, row[0].h) * 0.45)
      rows.push((row = []));
    row.push(c);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x));
}
async function identify(guard, task, step, check, smart, note, expected) {
  const { signal } = guard;
  const same = () => {
    signal.throwIfAborted();
    if (expected && expected !== guard.activeWindow())
      throw Error("The active window changed.");
  };
  // Wait briefly for a just-opened menu or page to populate its controls.
  for (let pass = 0; pass < 2; pass++) {
    same();
    const frame = await guard.read();
    await check();
    same();
    await guard.observe(frame);
    const items = (await guard.observation?.map) || [];
    same();
    if (task.desired != null || task.alias) {
      const matches = items.filter(
        (c) =>
          (task.alias
            ? ["button", "menuitem"]
            : ["switch", "checkbox"]
          ).includes(c.role) && c.name.toLowerCase() === task.label,
      );
      if (matches.length > 1) throw Error("Multiple controls have that name.");
      const item = matches[0];
      if (item && hit(items, item.x, item.y) === item) {
        const state = item.target.control.selected;
        if (!task.alias && typeof state !== "boolean")
          throw Error("Could not read the switch.");
        await guard.select(item);
        same();
        if (!task.alias && state === task.desired) return null;
        return {
          ...step,
          target: item.name,
          x: item.x,
          y: item.y,
          ordinalOnly: true,
          desired: task.desired,
        };
      }
    } else if (task.ordinal != null) {
      const candidates = task.filter
        ? items.filter((c) => findLabel([c], { label: task.filter }))
        : items;
      const cards = ordered(candidates, task.role);
      const item = (
        task.video ? cards.filter((c) => videoTitle(c.name)) : cards
      ).at(task.ordinal);
      if (item && hit(items, item.x, item.y) === item) {
        await guard.select(item);
        same();
        return {
          ...step,
          ...(task.video ? { videoTitle: videoTitle(item.name) } : {}),
          ...(semantic(item.name) ? { goal: true } : {}),
          target: item.name,
          x: item.x,
          y: item.y,
          ordinalOnly: true,
        };
      }
    } else {
      if (findLabel(items, { label: step.target })) return step;
      if (items.some((c) => findLabel([c], { label: step.target })))
        throw Error("Multiple controls have that name.");
      if (!smart) return step;
      if (pass) {
        note("Checking the label at 2× zoom");
        const point = await zoomTarget(frame, step.target, signal);
        await check();
        same();
        if (!point) return step;
        // Never override a different accessible control with a pixel guess.
        if (
          items.some(
            (c) =>
              point.x >= c.left &&
              point.x < c.left + c.w &&
              point.y >= c.top &&
              point.y < c.top + c.h,
          )
        )
          throw Error("The text and control do not agree.");
        return { ...step, ...point, visualOnly: true };
      }
    }
    if (!pass) {
      await guard.delay(165);
      await check();
    }
  }
  throw Error("Could not uniquely identify that control.");
}
function videoTitle(value) {
  if (
    /\b(?:sponsored|advertisement|ads?|shorts?|promoted)\b|विज्ञापन/i.test(value)
  )
    return;
  const name = value.toLowerCase();
  const title = name
    .replace(
      /(?:\s*[-,·]?\s*(?:\d{1,2}:\d{2}(?::\d{2})?|(?:\d+ (?:hours?|minutes?|seconds?)\s*)+|video))$/,
      "",
    )
    .trim();
  if (name !== title && title.length >= 3) return title;
}
module.exports = { identify, closeVision, ordered, zoomTarget, videoTitle };
