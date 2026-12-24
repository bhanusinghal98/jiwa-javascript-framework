// Generate accessible SVG figures from the recorded trials. No network calls.
const { rows, pointing, vision, median } = require("./results");
const { controls } = require("./pointing");

const blue = "#2463eb",
  ink = "#102444",
  gray = "#485e7a",
  teal = "#05785f";
const text = (
  x,
  y,
  label,
  size = 22,
  fill = ink,
  weight = 400,
  anchor = "start",
) =>
  `<text x="${x}" y="${y}" font-size="${size}" fill="${fill}" font-weight="${weight}" text-anchor="${anchor}">${label}</text>`;
const rect = (x, y, w, h, color, r = 10) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}" rx="${r}"/>`;
const line = (x1, y1, x2, y2, color = "#cdd9e7", width = 2) =>
  `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}"/>`;
const dot = (x, y, color, r = 7) =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="white" stroke-width="2"/>`;
function figure(h, title, body) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 920 ${h}" width="920" height="${h}" role="img" aria-labelledby="title" font-family="Arial, sans-serif">
<title id="title">${title}</title>
${rect(0, 0, 920, h, "#f2f6fc", 22)}
${body.join("\n")}
</svg>\n`;
}
function routes() {
  const box = (x, y, w, label, color = "#fff", fill = ink) =>
    rect(x, y, w, 62, color, 12) +
    text(x + w / 2, y + 39, label, 22, fill, 600, "middle");
  const path = (d) =>
    `<path fill="none" stroke="#6b85ac" stroke-width="2.5" d="${d}" marker-end="url(#arrow)"/>`;
  return figure(446, "How Opensky handles a local command", [
    '<defs><marker id="arrow" orient="auto" markerWidth="8" markerHeight="8" refX="6" refY="3"><path d="M0 0 L6 3 L0 6" fill="#6b85ac"/></marker></defs>',
    text(32, 46, "Two ways through a local command", 28, ink, 700),
    box(32, 75, 178, "Microphone"),
    path("M210 106H258"),
    box(262, 75, 148, "Whisper"),
    box(32, 172, 178, "Typed text"),
    path("M210 203H444V169H493"),
    path("M410 106H444V132H493"),
    box(497, 119, 186, "Parse text", ink, "white"),
    path("M683 150H724V107H758"),
    box(762, 76, 126, "Scroll", "#d5f4e9", teal),
    text(824, 166, "Built-in", 19, teal, 600, "middle"),
    text(497, 220, "Needs a picture", 19, blue, 600),
    path("M590 181V193M590 233V260H141V301"),
    box(32, 305, 218, "Capture screen"),
    path("M250 336H294"),
    box(298, 305, 202, "Vision model", "#dce9ff", blue),
    path("M500 336H544"),
    box(548, 305, 152, "Check [x,y]"),
    path("M700 336H744"),
    box(748, 305, 140, "Label", blue, "white"),
    text(
      32,
      408,
      "“Point to the mute button” follows the lower path. “Scroll down” skips it.",
      21,
      gray,
    ),
  ]);
}
function live() {
  const start = 800,
    end = 1650;
  const x = (n) => 248 + (625 * (n - start)) / (end - start);
  const contents = [
    text(32, 48, "End of speech to first action request", 29, ink, 700),
    text(
      32,
      81,
      "Four sessions per route. Dots show individual requests. A line marks the median.",
      20,
      gray,
    ),
  ];
  for (const n of [800, 1000, 1200, 1400, 1600]) {
    contents.push(
      line(x(n), 107, x(n), 272),
      text(x(n), 306, (n / 1000).toFixed(1) + " s", 20, gray, 400, "middle"),
    );
  }
  for (const [i, p] of ["google", "openrouter"].entries()) {
    const times = rows("gemini")
      .filter((r) => r.provider === p)
      .map((r) => r.actionMs)
      .sort((a, b) => a - b);
    const y = 147 + i * 88,
      color = [blue, teal][i],
      mid = median(times);
    contents.push(
      text(32, y - 5, i ? "OpenRouter" : "Google AI Studio", 22, ink, 700),
      text(32, y + 23, i ? "Gemini 3.8 Live" : "Gemini 4 Live", 19, gray),
      line(x(start), y, x(end), y, "#b8cae0"),
      line(x(mid), y - 19, x(mid), y + 19, color, 4),
    );
    times.forEach((n, j) =>
      contents.push(dot(x(n), y + (i && j < 2 ? j * 18 - 9 : 0), color, 8)),
    );
  }
  return figure(336, "Live audio to action in eight Gemini sessions", contents);
}
function chart() {
  const contents = [
    text(32, 48, "Time to point at a control", 29, ink, 700),
    text(32, 84, "Median of seven screenshots per model", 21, gray),
    text(858, 84, "Hits", 20, gray, 600, "middle"),
  ];
  for (const [i, [name, label]] of vision.entries()) {
    const run = pointing(name),
      y = 130 + i * 71;
    const color =
      run.hits < 2 ? "#b45215" : name.startsWith("studio") ? teal : blue;
    contents.push(
      text(32, y, label, 22, ink, 700),
      text(
        32,
        y + 24,
        name.startsWith("studio") ? "MonstarX Studio" : "Ollama",
        18,
        gray,
      ),
      rect(268, y - 10, 414, 28, "#e0e8f5", 6),
      rect(268, y - 10, (run.medianMs * 414) / 5000, 28, color, 6),
      text(
        792,
        y + 12,
        (run.medianMs / 1000).toFixed(2) + " s",
        22,
        ink,
        600,
        "end",
      ),
      text(858, y + 12, run.hits + "/7", 22, color, 700, "middle"),
    );
  }
  contents.push(
    text(268, 478, "0", 18, gray),
    text(682, 478, "5 seconds", 18, gray, 400, "end"),
  );
  return figure(
    500,
    "Local models on identical images, including missed targets",
    contents,
  );
}
function checkbox() {
  const box = controls.find((c) => c[0] === "preferences")[2];
  const points = vision
    .filter(([name]) => !name.startsWith("gemma"))
    .map(([name]) =>
      pointing(name).results.find((r) => r.screen === "preferences"),
    );
  const content = [
    text(32, 48, "The same predictions, rescored", 29, ink, 700),
  ];
  const y = (n) => 111 + (n - 650) * 3.05;
  for (const [i, name] of ["Original test", "Measured in Electron"].entries()) {
    const dx = 84 + 445 * i,
      x = (n) => dx + (n - 810) * 3.05;
    const bounds = i
      ? box
      : rows("qwen3-vl-2b").find((r) => r.screen === "preferences").box;
    const [left, top, right, bottom] = bounds;
    content.push(
      text(dx + 160, 92, name, 22, i ? teal : "#a44016", 600, "middle"),
      rect(dx, 110, 330, 264, "white"),
    );
    for (const tick of [660, 680, 700, 720])
      content.push(
        text(dx - 10, y(tick) + 6, tick, 18, gray, 400, "end"),
        line(dx, y(tick), dx + 330, y(tick), "#e5ebf3"),
      );
    content.push(
      `<rect x="${x(left)}" y="${y(top)}" width="${3.05 * (right - left + 1)}" height="${3.05 * (bottom - top + 1)}" stroke="${i ? teal : "#c64e19"}" stroke-width="3" rx="7" fill="${i ? "#ccf6e9" : "#ffeadc"}"/>`,
    );
    for (const p of points) content.push(dot(x(p.x), y(p.y), blue, 6));
    content.push(
      text(
        dx + 160,
        408,
        `Rows ${top}–${bottom}  ·  ${i ? 4 : 0}/4 inside`,
        20,
        ink,
        600,
        "middle",
      ),
    );
  }
  content.push(
    text(
      32,
      457,
      "Blue marks are the four Qwen predictions. Two fell on exactly the same pixel.",
      20,
      gray,
    ),
  );
  return figure(482, "Why the checkbox appeared to be a miss", content);
}
module.exports = { routes, live, pointing: chart, checkbox };
