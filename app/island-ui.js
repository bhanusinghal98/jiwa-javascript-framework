// Draws the island. The main process says what it shows; this only grows it
// out of the notch, folds it back, and passes on clicks.
const $ = (id) => document.getElementById(id);
const island = $("island");
const label = $("label");
const wave = new Wave($("wave"));
let shown = false;
let sizes = {};
// What shows before × for each tone, and how wide it is.
const marks = { listen: "wave", reply: "wave", work: "dots", done: "check" };
const markWidth = { wave: 20, dots: 18, check: 12, mute: 14 };
// The right side, in points: its edges and ×, then the mark and its gap.
const CLOSE = 6 + 18 + 7;
const GAP = 6;
window.jiwaIsland.onSizes((next) => {
  sizes = next;
  for (const [name, value] of Object.entries(next))
    document.documentElement.style.setProperty("--" + name, value + "px");
});
// The left side holds Jiwa's mark and the word: as wide as the word needs,
// within the room the window has. The row under the notch wants a bit more.
function leftWidth(text, tall) {
  const measure = $("measure");
  measure.textContent = text;
  const words = Math.ceil(measure.getBoundingClientRect().width);
  const width = 12 + 14 + 6 + words + 12;
  return Math.min(sizes["left-max"] || 150, Math.max(tall ? 112 : 92, width));
}
window.jiwaIsland.onView((view) => {
  if (!view) {
    shown = false;
    island.className = "closed";
    wave.stop();
    window.jiwaIsland.mouse(false);
    return;
  }
  const changed = shown && label.textContent !== view.label;
  label.textContent = view.label;
  $("detail").textContent = view.detail;
  // Muted, the crossed-out microphone takes the voice's place.
  const mark = view.muted ? "mute" : marks[view.tone] || "";
  island.dataset.mark = mark;
  island.style.setProperty("--lw", leftWidth(view.label, view.tall) + "px");
  // The right side holds the voice moving, then × at the edge.
  const right = CLOSE + (mark ? markWidth[mark] + GAP : 0);
  island.style.setProperty(
    "--rw",
    Math.min(sizes.right || right, right) + "px",
  );
  if (mark === "wave") wave.start();
  else wave.stop();
  if (changed) {
    label.classList.remove("swap");
    void label.offsetWidth;
    label.classList.add("swap");
  }
  const looks = [view.tone, view.tall && "tall"].filter(Boolean).join(" ");
  if (shown) {
    island.className = looks;
    return;
  }
  // Start from the notch's own size so the island visibly grows out of it.
  shown = true;
  island.className = "closed " + view.tone;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (shown) island.className = looks;
    }),
  );
});
window.jiwaIsland.onLevel((level) => wave.set(level));
island.onmouseenter = () => shown && window.jiwaIsland.mouse(true);
island.onmouseleave = () => window.jiwaIsland.mouse(false);
$("close").onclick = (e) => {
  e.stopPropagation();
  window.jiwaIsland.close();
};
island.onclick = () => shown && window.jiwaIsland.open();
