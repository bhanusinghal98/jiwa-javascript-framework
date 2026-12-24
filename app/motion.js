// A pointer path that moves like a hand: a gentle curve, slow start and
// finish, longer moves taking longer, and a small overshoot that is
// corrected on long moves. Every point is an integer screen position in
// logical pixels, timed in milliseconds from the start. The last point is
// always exactly the target.

const minimumJerk = (t) => t * t * t * (10 - 15 * t + 6 * t * t);

function clampTo(bounds, p) {
  if (!bounds) return p;
  return {
    x: Math.min(bounds.x + bounds.width - 1, Math.max(bounds.x, p.x)),
    y: Math.min(bounds.y + bounds.height - 1, Math.max(bounds.y, p.y)),
  };
}

// Fitts's law: time grows with the log of distance over target size.
function duration(distance, slow) {
  const [base, per, low, high] = slow
    ? [200, 105, 170, 900]
    : [150, 85, 120, 700];
  const time = base + per * Math.log2(1 + distance / 24);
  return Math.round(Math.min(high, Math.max(low, time)));
}

// One curved, eased stroke from a to b.
function stroke(a, b, time, bend, random, step) {
  const dx = b.x - a.x,
    dy = b.y - a.y;
  const length = Math.hypot(dx, dy) || 1;
  // Control point beside the straight line, so the stroke arcs slightly.
  const cx = (a.x + b.x) / 2 - (dy / length) * bend,
    cy = (a.y + b.y) / 2 + (dx / length) * bend;
  const count = Math.max(1, Math.round(time / step));
  // A faint, smooth tremor that vanishes at both ends.
  const phase = random() * Math.PI * 2,
    tremor = Math.min(1.2, length / 300);
  const points = [];
  for (let i = 1; i <= count; i++) {
    const u = minimumJerk(i / count);
    const v = 1 - u;
    const wobble =
      Math.sin(phase + u * Math.PI * 3) * tremor * Math.sin(u * Math.PI);
    points.push({
      x: v * v * a.x + 2 * v * u * cx + u * u * b.x - (dy / length) * wobble,
      y: v * v * a.y + 2 * v * u * cy + u * u * b.y + (dx / length) * wobble,
      t: (time * i) / count,
    });
  }
  return points;
}

function humanPath(
  start,
  end,
  { slow = false, bounds, random = Math.random, step = 8 } = {},
) {
  const dx = end.x - start.x,
    dy = end.y - start.y;
  const distance = Math.hypot(dx, dy);
  if (distance < 2) return [{ x: end.x, y: end.y, t: 0 }];
  const time = duration(distance, slow);
  // Arc to one side by up to about a tenth of the distance.
  const bend =
    (random() < 0.5 ? -1 : 1) *
    Math.min(80, distance * (0.03 + random() * 0.08));
  let points;
  if (distance > 240) {
    // Overshoot a little past the target, then settle onto it.
    const over = Math.min(14, distance * 0.025) * (0.6 + random() * 0.4);
    const ux = dx / distance,
      uy = dy / distance;
    const past = clampTo(bounds, {
      x: end.x + ux * over - uy * over * 0.3,
      y: end.y + uy * over + ux * over * 0.3,
    });
    const main = Math.round(time * 0.84);
    const settle = Math.max(70, time - main);
    points = [
      ...stroke(start, past, main, bend, random, step),
      ...stroke(past, end, settle, 0, random, step).map((p) => ({
        ...p,
        t: p.t + main,
      })),
    ];
  } else points = stroke(start, end, time, bend, random, step);
  const route = [];
  for (const p of points) {
    const q = clampTo(bounds, { x: Math.round(p.x), y: Math.round(p.y) });
    const prev = route.at(-1);
    // Skip repeats; keep the time of the first.
    if (prev && prev.x === q.x && prev.y === q.y) continue;
    route.push({ ...q, t: Math.round(p.t) });
  }
  const tail = route.at(-1);
  if (!tail || tail.x !== end.x || tail.y !== end.y)
    route.push({ x: end.x, y: end.y, t: time });
  return route;
}

// A short, varied pause before pressing, like a person confirming the spot.
const settleBeforeClick = (random = Math.random) =>
  Math.round(45 + random() * 55);

// Keep wheel detents intact. Some Windows applications drop fractional ticks.
function wheelPath(dy) {
  const count = Math.min(16, Math.max(1, Math.floor(Math.abs(dy) / 120)));
  const result = [];
  let sent = 0;
  for (let i = 1; i <= count; i++) {
    const total = i === count ? dy : Math.round((dy * i) / count / 120) * 120;
    result.push({
      dy: total - sent,
      delay: i === 1 ? 0 : Math.round(16 + 24 * Math.abs((2 * i) / count - 1)),
    });
    sent = total;
  }
  return result;
}
module.exports = { humanPath, duration, settleBeforeClick, wheelPath };
