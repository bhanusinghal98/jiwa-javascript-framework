// Hears “Allow” or the other button while a question is open. Speech becomes
// text on this computer, even when a live model was listening before.
const { Speech } = require("../speech");

const bare = (text) =>
  String(text)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const refusals = ["no", "cancel", "stop", "dont", "no thanks", "dont do it"];

// “Allow” counts only as the whole sentence. Saying no is easier on purpose.
function spokenAnswer(text, { yes, no }) {
  const said = bare(text);
  if (!said) return null;
  if ([bare(no), ...refusals].includes(said)) return false;
  return said === bare(yes) || said === "allow" ? true : null;
}

class Answer {
  constructor({ rate, words, transcribe, answer, level }) {
    this.controller = new AbortController();
    // Whatever was being said when the question appeared isn't an answer to it.
    this.quiet = 0;
    const { signal } = this.controller;
    this.level = level;
    this.speech = new Speech(
      () => {},
      async (audio) => {
        const text = await transcribe(audio, signal).catch(() => "");
        if (signal.aborted) return;
        const result = spokenAnswer(text, words);
        if (result !== null) answer(result);
      },
      undefined,
      rate,
    );
  }
  audio(bytes) {
    if (this.controller.signal.aborted) return;
    const data = Buffer.from(bytes);
    if (this.quiet < 8) {
      let peak = 0;
      for (let i = 0; i + 1 < data.length; i += 2)
        peak += data.readInt16LE(i) ** 2;
      this.quiet = peak / (data.length / 2) < 380 ** 2 ? this.quiet + 1 : 0;
      return;
    }
    this.speech.push(data);
  }
  close() {
    this.controller.abort();
    this.speech.reset();
  }
}
module.exports = { Answer, spokenAnswer };
