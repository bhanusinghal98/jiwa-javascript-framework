const { app, nativeImage } = require("electron");
const fs = require("node:fs");
const { Resvg } = require("@resvg/resvg-js");

// README links have no native controls. Keep the video poster clean for the
// HTML player and render a separate play control for the GitHub link.
for (const [name, duration] of [
  ["shopping", "0:33"],
  ["stargazing", "3:40"],
]) {
  const poster = fs.readFileSync(`docs/demo/${name}.jpg`, "base64");
  const preview = new Resvg(`
  <svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1440" height="810">
    <defs>
      <linearGradient id="blue" x1="20%" y1="0%" x2="80%" y2="100%">
        <stop stop-color="#2084fa"/><stop offset="1" stop-color="#1240d4"/>
      </linearGradient>
      <filter id="shadow" x="-50%" y="-50%" width="200%" height="200%">
        <feGaussianBlur stdDeviation="14"/>
      </filter>
    </defs>
    <image width="1440" height="810" xlink:href="data:image/jpeg;base64,${poster}"/>
    <g transform="translate(720 405)">
      <circle cy="10" r="66" fill="#001737" opacity=".32" filter="url(#shadow)"/>
      <circle r="64" fill="url(#blue)" stroke="white" stroke-width="4"/>
      <path d="M-20-24 Q-20-30-14-27 L28-4 Q35 0 28 4 L-14 27 Q-20 30-20 24Z" fill="white"/>
    </g>
    <rect x="1292" y="702" width="114" height="53" rx="13" fill="#081b37" opacity=".96"/>
    <text x="1349" y="740" text-anchor="middle" fill="white" font-family="Arial" font-weight="700" font-size="32">${duration}</text>
  </svg>`);
  const card = nativeImage.createFromBuffer(preview.render().asPng());
  fs.writeFileSync(`docs/demo/${name}-preview.jpg`, card.toJPEG(89));
}
app.quit();
