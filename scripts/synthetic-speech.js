const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");

function speech(rate, prompt, voice) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "opensky-speech-"));
  try {
    const raw = path.join(dir, "voice.aiff"),
      wav = path.join(dir, "voice.wav");
    execFileSync("/usr/bin/say", [
      ...(voice ? ["-v", voice] : []),
      "-o",
      raw,
      prompt,
    ]);
    execFileSync("/usr/bin/afconvert", [
      raw,
      "-f",
      "WAVE",
      "-d",
      "LEI16@" + rate,
      "-c",
      "1",
      wav,
    ]);
    const bytes = fs.readFileSync(wav);
    return bytes.subarray(bytes.indexOf("data") + 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
module.exports = speech;
