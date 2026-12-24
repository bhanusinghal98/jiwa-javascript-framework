// Check the packaged model server without its 1.9 GB model. It has to start on
// this computer, refuse a missing model and never leave a process behind.
// Pass --model <folder> to also load a downloaded model and ask it something.
const assert = require("node:assert/strict");
const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { join, resolve } = require("node:path");
const { ModelServer, program } = require("../app/on-device");

async function main() {
  const dir = resolve(process.argv[2] || "");
  const file = join(dir, program(process.platform));
  // Its stdin stays open, because it exits when that closes.
  const child = spawn(file, ["--version"], { timeout: 30000 });
  let output = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => (output += data));
  const [status] = await once(child, "close");
  assert.equal(status, 0, output);
  assert.match(output, /version/i);
  console.log("The model server runs on this computer.");

  const missing = new ModelServer(dir, dir, { timeout: 30000 });
  await assert.rejects(missing.start());
  missing.close();
  console.log("Without a model it stops and says so.");

  const at = process.argv.indexOf("--model");
  if (at < 0) return;
  const server = new ModelServer(dir, resolve(process.argv[at + 1]));
  try {
    const url = await server.start();
    const response = await fetch(url + "/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: [{ role: "user", content: "Reply with the word ready." }],
        max_tokens: 10,
        temperature: 0,
      }),
    });
    assert.equal(response.status, 200);
    const { choices } = await response.json();
    assert.match(choices[0].message.content, /ready/i);
    const open = new URL(url).origin + "/v1/models";
    assert.notEqual((await fetch(open)).status, 200);
    console.log("It loads the model, answers, and hides from web pages.");
  } finally {
    server.close();
  }
}
main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
