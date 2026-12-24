const test = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { compileFunction } = require("node:vm");
const { setImmediate: tick } = require("node:timers/promises");

function microphone(getUserMedia) {
  const check = compileFunction(
    readFileSync(require.resolve("../app/mic-check"), "utf8") +
      "\nreturn microphoneCheck",
    ["navigator", "AudioContext"],
  )(
    { mediaDevices: { getUserMedia } },
    class {
      createAnalyser() {
        return {
          getFloatTimeDomainData(buf) {
            buf.fill(0);
          },
        };
      }
      createMediaStreamSource() {
        return { connect() {} };
      }
      async resume() {}
      async close() {}
    },
  );
  const button = {},
    meter = { hidden: true },
    result = {};
  const stop = check(button, meter, result);
  return { stop, start: button.onclick, meter, result };
}
test("closing the dashboard check releases delayed mic access without starting a meter", async () => {
  const access = Promise.withResolvers();
  let stopped = 0;
  const mic = microphone(() => access.promise);
  const ready = mic.start();
  mic.stop();
  access.resolve({
    getTracks: () => [
      {
        stop() {
          stopped++;
        },
      },
    ],
  });
  await ready;
  assert.equal(stopped, 1);
  assert.equal(mic.meter.hidden, true);
});
test("a denied microphone is explained once, with no automatic new prompt", async () => {
  let attempts = 0;
  const mic = microphone(async () => {
    attempts++;
    throw new DOMException("blocked", "NotAllowedError");
  });
  await mic.start();
  assert.equal(attempts, 1);
  assert.match(mic.result.textContent, /Allow microphone access/);
  assert.equal(mic.meter.hidden, true);
});
test("a silent microphone never reports success and is released after six seconds", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  let stopped = 0;
  const track = {
    stop() {
      stopped++;
    },
    readyState: "live",
  };
  const mic = microphone(async () => ({
    getTracks: () => [track],
    getAudioTracks: () => [track],
  }));
  await mic.start();
  assert.equal(mic.meter.hidden, false);
  t.mock.timers.tick(6001);
  await tick();
  assert.equal(stopped, 1);
  assert.match(mic.result.textContent, /No clear signal/);
  assert.equal(mic.meter.hidden, true);
});
