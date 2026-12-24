// The view in setup. One number, the height, decides everything: at 0 it is
// night at the foot of the mountains, at 1 it is daylight above the clouds.
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
const css = (c, a = 1) => `rgba(${c.map(Math.round)},${a})`;
const smooth = (from, to, x) => {
  const t = Math.max(0, Math.min(1, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
// Sky at the top, middle and horizon, and the color of the nearest peaks.
const light = [
  ["#050a1c", "#0e2554", "#3a72b4", "#040819"],
  ["#08205a", "#1d5dc0", "#8fcbf6", "#051233"],
  ["#0f5bd6", "#49a5f8", "#d9f2ff", "#123c86"],
].map((row) => row.map(hex));
const rows = [
  [292, 150, 0.011, 3],
  [342, 140, 0.0125, 41],
  [396, 128, 0.0105, 87],
  [462, 112, 0.0095, 133],
  [540, 96, 0.008, 211],
].map(([y, tall, rate, seed]) => ({
  y,
  tall,
  heights: Array.from({ length: 241 }, (_, i) => ridge(i * 3 * rate, seed)),
}));
function puff(seed, flat) {
  const canvas = document.createElement("canvas");
  canvas.width = 420;
  canvas.height = 200;
  const c = canvas.getContext("2d");
  for (const [color, drop] of [
    ["130,178,232", 14],
    ["255,255,255", 0],
  ])
    for (let i = 0; i < 64; i++) {
      const u = hash(seed + i) + hash(seed + i + 99) - 1;
      const x = 210 + u * 165;
      const r = (16 + hash(seed + i * 3) * 36) * (1 - Math.abs(u) * 0.5);
      const y =
        142 - hash(seed + i * 7) * (flat ? 20 : 74) * (1 - Math.abs(u)) + drop;
      const g = c.createRadialGradient(x, y - r * 0.25, 0, x, y, r);
      g.addColorStop(0, `rgba(${color},.5)`);
      g.addColorStop(1, `rgba(${color},0)`);
      c.fillStyle = g;
      c.fillRect(x - r, y - r, 2 * r, 2 * r);
    }
  return canvas;
}
class Sky {
  constructor(canvas) {
    this.canvas = canvas;
    this.height = this.target = 0;
    this.still = matchMedia("(prefers-reduced-motion: reduce)");
    this.clouds = [puff(5), puff(23), puff(61), puff(90, true)];
    this.last = 0;
    document.addEventListener("visibilitychange", () => this.run());
  }
  climb(to) {
    this.from = this.height;
    this.target = to;
    this.began = performance.now();
    this.run();
  }
  run() {
    if (this.frame || document.hidden) return;
    const step = (time) => {
      this.frame = null;
      if (document.hidden) return;
      // 30 frames a second is enough for mist and stars.
      if (time - this.last > 30) {
        this.last = time;
        const t = this.still.matches
          ? 1
          : Math.min(1, (time - (this.began ?? 0)) / 1400);
        const ease = 1 - (1 - t) ** 3;
        this.height =
          (this.from ?? 0) + (this.target - (this.from ?? 0)) * ease;
        this.draw(this.still.matches ? 52000 : time);
        if (this.still.matches) return;
      }
      this.frame = requestAnimationFrame(step);
    };
    this.frame = requestAnimationFrame(step);
  }
  draw(time) {
    const { canvas, height: up } = this;
    const ratio = Math.min(2, devicePixelRatio) || 1;
    const width = Math.round(720 * ratio);
    if (canvas.width !== width) {
      canvas.width = width;
      canvas.height = Math.round(596 * ratio);
    }
    const c = canvas.getContext("2d");
    const half = up < 0.5 ? 0 : 1;
    const t = (up - half * 0.5) / 0.5;
    const [top, middle, horizon, ink] = light[half].map((color, i) =>
      mix(color, light[half + 1][i], t),
    );
    c.setTransform(ratio, 0, 0, ratio, 0, 0);
    let g = c.createLinearGradient(0, 0, 0, 470);
    g.addColorStop(0, css(top));
    g.addColorStop(0.55, css(middle));
    g.addColorStop(1, css(horizon));
    c.fillStyle = g;
    c.fillRect(0, 0, 720, 600);
    const stars = 1 - smooth(0.1, 0.5, up);
    if (stars > 0)
      for (let i = 0; i < 120; i++) {
        const y = hash(i + 9) * 340;
        const twinkle = 0.75 + 0.25 * Math.sin(time / 900 + i);
        const size = hash(i + 200) > 0.93 ? 1.9 : 1.05;
        c.fillStyle = `rgba(225,240,255,${stars * (0.2 + 0.7 * hash(i + 50)) * (1 - y / 400) * twinkle})`;
        c.fillRect(hash(i) * 720, y + up * 90, size, size);
      }
    const glow = 330 - up * 60;
    g = c.createRadialGradient(540, glow, 0, 540, glow, 380);
    g.addColorStop(0, css(mix(horizon, [255, 255, 255], 0.5), 0.5));
    g.addColorStop(1, css(horizon, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, 720, 600);
    const fall = smooth(0.68, 1, up);
    for (const [depth, row] of rows.entries()) {
      const y = row.y + up * 26 * depth + fall * (120 + depth * 95);
      const color = mix(
        mix(horizon, middle, 0.35),
        ink,
        [0.2, 0.42, 0.63, 0.83, 0.97][depth],
      );
      c.beginPath();
      c.moveTo(0, 600);
      for (let i = 0; i <= 240; i++)
        c.lineTo(i * 3, y - (row.heights[i] - 0.42) * row.tall * 1.5);
      c.lineTo(720, 600);
      c.closePath();
      g = c.createLinearGradient(0, y - 80, 0, y + 130);
      g.addColorStop(0, css(color));
      g.addColorStop(
        1,
        css(mix(color, horizon, depth < 4 ? 0.42 - depth * 0.08 : 0)),
      );
      c.fillStyle = g;
      c.fill();
      c.strokeStyle = css(
        mix(color, [255, 255, 255], 0.5),
        0.34 - depth * 0.06,
      );
      c.lineWidth = 1;
      c.stroke();
      if (depth < 4 && up < 0.9) {
        const drift = ((time / 1000) * (0.4 + depth * 0.35)) % 360;
        c.globalAlpha = 0.13 * (1 - fall);
        c.drawImage(this.clouds[3], drift - 240, y - 70, 560, 150);
        c.drawImage(this.clouds[3], drift + 150, y - 60, 560, 150);
        c.globalAlpha = 1;
      }
    }
    const cover = smooth(0.66, 0.98, up);
    if (cover <= 0) return;
    c.globalAlpha = cover;
    for (let r = 0; r < 5; r++)
      for (let i = 0; i < 6; i++) {
        const scale = (0.9 + r * 0.32) * 0.8;
        const x =
          ((i * 190 + r * 83 + (time / 1000) * (2 + r * 2.2)) % 1140) - 330;
        const y = 292 + r * 62 + (1 - cover) * 260;
        c.drawImage(this.clouds[(i + r) % 3], x, y, 420 * scale, 200 * scale);
      }
    c.globalAlpha = 1;
    g = c.createLinearGradient(0, 400, 0, 560);
    g.addColorStop(0, "rgba(236,247,255,0)");
    g.addColorStop(1, `rgba(236,247,255,${0.96 * cover})`);
    c.fillStyle = g;
    c.fillRect(0, 400, 720, 200);
  }
}
