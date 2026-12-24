// Run the real speech server from a build or an unpacked app. It transcribes a
// public recording and never opens the microphone.
//   npm run test:whisper -- [path to the whisper folder]
const assert = require("node:assert/strict");
const { fork } = require("node:child_process");
const { createHash } = require("node:crypto");
const path = require("node:path");
const { setTimeout: delay } = require("node:timers/promises");
const { WhisperServer, programs } = require("../app/whisper");
const { transcribe, usePackagedWhisper } = require("../app/local-services");

const sample = {
  // President Kennedy's inaugural address, from the pinned whisper.cpp source.
  url: "https://raw.githubusercontent.com/ggml-org/whisper.cpp/96ec4d9823e9d0211944172da35f9f29134af990/samples/jfk.wav",
  sha256: "59dfb9a4acb36fe2a2affc14bacbee2920ff435cb13cc314a08c13f66ba7860e",
};
const folder = path.resolve(
  process.argv[2] ||
    path.join(
      __dirname,
      "../vendor/whisper",
      (process.platform === "win32" ? "win" : "mac") + "-" + process.arch,
    ),
);

async function main() {
  const res = await fetch(sample.url);
  const data = Buffer.from(await res.arrayBuffer());
  assert.equal(createHash("sha256").update(data).digest("hex"), sample.sha256);
  const clip = "data:audio/wav;base64," + data.toString("base64");
  for (const program of programs(process.platform)) {
    const server = new WhisperServer(folder, { list: [program] });
    assert(server.available(), "Incomplete speech files in " + folder);
    usePackagedWhisper(server);
    try {
      const { signal } = new AbortController();
      let start = performance.now();
      const url = await server.start();
      const startup = Math.round(performance.now() - start);
      // Anything that doesn't know the address must not reach the server.
      const root = new URL("/", url);
      for (const name of ["health", "inference", "load"])
        assert.equal((await fetch(new URL(name, root))).status, 404);
      start = performance.now();
      const text = await transcribe(clip, fetch, signal, "en");
      const elapsed = Math.round(performance.now() - start);
      assert.match(text, /ask not what your country can do for you/i);
      console.log(
        `${program} started in ${startup} ms and transcribed 11 s in ${elapsed} ms`,
      );
      const child = server.child;
      child.kill();
      while (server.url) await delay(20);
      assert.match(await transcribe(clip, fetch, signal, "en"), /ask not/i);
      assert.notEqual(server.child.pid, child.pid);
    } finally {
      server.close();
    }
  }
  console.log("A stopped server restarts on the next request");

  // Simulate a crash. The parent gets no chance to clean up after itself.
  const parent = fork(__filename, [folder], {
    env: { ...process.env, OPENSKY_WHISPER_PARENT: "1" },
  });
  const pid = await new Promise((resolve, reject) => {
    parent.once("message", resolve);
    parent.once("exit", () => reject(Error("The test app exited early.")));
  });
  parent.kill("SIGKILL");
  for (let wait = 0; alive(pid); wait++) {
    if (wait > 100) {
      process.kill(pid);
      throw Error("The speech server outlived Opensky.");
    }
    await delay(50);
  }
  console.log("The server exits when Opensky is force quit");
}
function alive(pid) {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}
async function parent() {
  const server = new WhisperServer(folder);
  await server.start();
  process.send(server.child.pid);
  setInterval(() => {}, 1000);
}
(process.env.OPENSKY_WHISPER_PARENT ? parent() : main()).catch((e) => {
  console.error(e);
  process.exit(1);
});
