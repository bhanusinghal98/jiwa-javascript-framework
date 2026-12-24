// The renderer sends 20 ms mono PCM16 blocks at the provider’s native rate.
function wave(data, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF");
  h.writeUInt32LE(data.length + 36, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return "data:audio/wav;base64," + Buffer.concat([h, data]).toString("base64");
}
function isLoud(data) {
  let power = 0;
  for (let i = 0; i < data.length; i += 2) power += data.readInt16LE(i) ** 2;
  return power > (data.length / 2) * 380 ** 2;
}
function noTranscript(client) {
  // Clear any provisional words so they don't look like an accepted command.
  client.partial?.("");
  if (client.missed) return client.missed();
  const message = "Whisper didn’t recognize a command. Try again or type it.";
  client.done(client.tr?.(message) ?? message);
}
// How long somebody can think in the middle of a sentence, in 20 ms blocks.
// Only local speech can wait this long, because it knows the words by then and
// doesn't keep a finished command waiting.
const thinkingBlocks = 45;
function suspicious(text, audio) {
  if (!text || /^(?:type|write|dictate|likho|लिखो)\s/iu.test(text.trim()))
    return false;
  const words = text
    .trim()
    .toLowerCase()
    .replace(/[.,!?।]/gu, "")
    .split(/\s+/);
  if (words.length >= 4 && /^(.{2,48}?)(?: \1){3,}$/.test(words.join(" ")))
    return true;
  if (
    words.length < 10 ||
    typeof audio !== "string" ||
    !audio.startsWith("data:audio/wav;base64,")
  )
    return false;
  const header = Buffer.from(audio.slice(22, 86), "base64");
  if (header.length < 44 || header.toString("ascii", 0, 4) !== "RIFF")
    return false;
  const seconds = header.readUInt32LE(40) / header.readUInt32LE(28);
  return seconds > 0 && words.length > Math.max(10, seconds * 8 + 2);
}
class Speech {
  constructor(start, submit, prepare, rate = 24000) {
    this.rate = rate;
    // The shortest pause that can end a request.
    this.pauseBlocks = 18;
    this.prepare = prepare;
    this.start = start;
    this.submit = submit;
    this.reset();
  }
  // `complete` says whether these words are a whole built-in command. It must
  // not act on them.
  useLocalTranscription(recognize, onPartial, complete = null) {
    this.pauseBlocks = 13;
    this.recognize = recognize;
    this.onPartial = onPartial;
    this.complete = complete;
  }
  discardTranscript() {
    this.pending?.controller.abort();
    this.pending = null;
  }
  discardPartial() {
    this.partialRequest?.controller.abort();
    this.partialRequest = null;
  }
  startPartial() {
    if (!this.onPartial || this.parts.length < 12 || this.parts.length > 150)
      return;
    const controller = new AbortController();
    const request = { controller };
    this.partialRequest = request;
    this.recognize(
      wave(Buffer.concat(this.parts), this.rate),
      controller.signal,
    )
      .then((text) => {
        if (this.partialRequest === request && text && text.trim())
          this.onPartial(text.trim());
      })
      .catch(() => {})
      .finally(() => {
        if (this.partialRequest === request) this.partialRequest = null;
      });
  }
  async transcript(audio, signal, pending) {
    if (pending) {
      const text = await pending.result;
      signal.throwIfAborted();
      const { error, last } = pending;
      // A timed-out clip already used the full Whisper budget. Other failures
      // get one more try.
      if (error && (last || error.cause?.name === "TimeoutError")) throw error;
      if ((text || last) && !suspicious(text, audio)) return text;
    }
    const text = await this.recognize(audio, signal);
    signal.throwIfAborted();
    return suspicious(text, audio) ? "" : text;
  }
  // Turn what was said so far into text, on this computer only.
  hear(last) {
    const controller = new AbortController();
    const pending = { controller, last };
    this.pending = pending;
    pending.result = this.recognize(
      wave(Buffer.concat(this.parts), this.rate),
      controller.signal,
    )
      .then(
        (text) => (pending.text = text),
        (error) => (pending.error = error),
      )
      .then(() => {
        pending.settled = true;
        if (this.complete && this.pending === pending) this.decide();
        return pending.text;
      });
  }
  // The shortest pause is over. A whole command ends the request. Anything
  // else gives the speaker time to go on.
  decide() {
    if (this.quiet < this.pauseBlocks || this.loud) return;
    const { pending } = this;
    if (!pending) return this.hear(true);
    if (!pending.settled || pending.stale) return;
    const { text, error, last } = pending;
    if (text) {
      if (
        !/(?:^|\s)(?:then|and|aur|phir|lekin|but|nahi|mat|और|फिर|मत)[,.!। ]*$/iu.test(
          text,
        ) &&
        this.complete(text)
      )
        this.end(true);
    } else if (last || error?.cause?.name === "TimeoutError") this.end();
    else this.hear(true);
  }
  end(command) {
    if (this.pending?.stale) this.discardTranscript();
    // The submitted turn now owns cancellation of the local request.
    const { pending } = this;
    this.pending = null;
    const audio = wave(Buffer.concat(this.parts), this.rate);
    this.reset();
    // The bar leaves the picture only now. Until here it shows that Jiwa is
    // still listening, with Stop in reach.
    if (this.complete && !command) this.prepare?.();
    this.submit(audio, pending);
  }
  reset() {
    this.discardTranscript();
    this.discardPartial();
    this.partialBlocks = 0;
    this.attempts = 0;
    this.parts = [];
    this.loud = 0;
    this.quiet = 0;
    this.active = false;
  }
  push(bytes) {
    const data = Buffer.from(bytes);
    if (data.length !== this.rate / 25) return;
    const loud = isLoud(data);
    this.parts.push(data);
    if (!this.active) {
      if (this.parts.length > 14) this.parts.shift();
      this.loud = loud ? this.loud + 1 : 0;
      if (this.loud >= 4) {
        const prefix = this.parts;
        this.start();
        this.parts = prefix;
        this.active = true;
        this.partialBlocks = 0;
      }
    } else {
      this.loud = loud ? this.loud + 1 : 0;
      // Later in a pause, a short noise isn't the speaker going on. In case it
      // was a word after all, the whole clip is transcribed again at the end.
      const talking = loud && (this.quiet < this.pauseBlocks || this.loud >= 4);
      if (talking) this.discardTranscript();
      else if (loud && this.pending) this.pending.stale = true;
      if (!loud) this.discardPartial();
      if (talking && !this.partialRequest) {
        this.partialBlocks++;
        if (this.partialBlocks >= 15) {
          this.partialBlocks = 0;
          this.startPartial();
        }
      }
      this.quiet = talking ? 0 : this.quiet + 1;
      // Preserve the existing remote audio and setup trial timing.
      if (!this.complete && this.quiet === this.pauseBlocks - 7)
        this.prepare?.();
      // Only Whisper can start early. Keep every action, screenshot and remote
      // request behind the end of speech. Limit repeat work on the local
      // server during longer dictation.
      if (
        this.recognize &&
        this.quiet === this.pauseBlocks - 7 &&
        this.parts.length <= 150 &&
        this.attempts < 2
      ) {
        this.attempts++;
        this.hear(false);
      }
      const limit = this.complete ? thinkingBlocks : this.pauseBlocks;
      if ((!loud && this.quiet >= limit) || this.parts.length >= 1500)
        this.end();
      else if (this.complete) this.decide();
    }
  }
}
module.exports = { Speech, wave, isLoud, noTranscript, suspicious };
