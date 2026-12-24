// The opening question comes from shopping.vtt. The second caption summarizes
// the answer visible in the bar. Hold both ends so the loop is readable.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { Resvg } = require("@resvg/resvg-js");

const docs = path.join(__dirname, "../docs");
const icon = fs
  .readFileSync(path.join(docs, "icon.svg"), "utf8")
  .replace("<svg ", '<svg x="12" y="11" width="38" height="38" ');
const voice = `<circle cx="31" cy="30" r="19" fill="#1267ea"/>
  <path d="M21 28v4m5-10v16m5-20v24m5-19v14m5-10v6" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/>`;

function caption(file, symbol, text, width) {
  const image = new Resvg(`
  <svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="60">
    <rect x="1" y="1" width="${width - 2}" height="58" rx="30" fill="#071c40" stroke="#aecbff" stroke-width="1.5"/>
    ${symbol}
    <text x="62" y="38" font-family="Arial" font-size="23" font-weight="700" fill="white">${text}</text>
  </svg>`);
  fs.writeFileSync(file, image.render().asPng());
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gif-"));
try {
  const ask = path.join(tmp, "ask.png");
  const answer = path.join(tmp, "answer.png");
  caption(ask, voice, "Can you pull up the reviews?", 416);
  caption(answer, icon, "The review is for the Clay White version.", 546);
  const filter = [
    "[0:v]crop=1440:760:0:0,scale=828:436:flags=lanczos,setsar=1,fps=12,tpad=start_mode=clone:start_duration=0.5:stop_mode=clone:stop_duration=1.4[video]",
    "[video][1:v]overlay=(W-w)/2:H-h-16:enable='lt(t,5.25)'[asked]",
    "[asked][2:v]overlay=(W-w)/2:H-h-16:enable='gte(t,5.25)',split[frames][colors]",
    "[colors]palettegen=stats_mode=diff:max_colors=256[palette]",
    "[frames][palette]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
  ].join(";");
  execFileSync(process.env.FFMPEG || "ffmpeg", [
    "-nostdin",
    "-hide_banner",
    "-loglevel",
    "error",
    "-y",
    "-ss",
    "16.0",
    "-t",
    "6.3",
    "-i",
    path.join(docs, "demo/shopping.mp4"),
    "-i",
    ask,
    "-i",
    answer,
    "-filter_complex",
    filter,
    "-an",
    "-loop",
    "0",
    "-map_metadata",
    "-1",
    path.join(docs, "demo/opensky.gif"),
  ]);
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
