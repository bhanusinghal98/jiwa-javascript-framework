const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { PassThrough } = require("node:stream");
const {
  terminalApprover,
  openTerminal,
  describe,
  printable,
} = require("../app/headless/approve");

function terminal(answer) {
  const input = new PassThrough();
  if (answer != null) input.end(answer);
  const shown = [];
  return { input, shown, open: () => ({ input, write: (t) => shown.push(t) }) };
}
const steps = [
  { action: "double_click", x: 500, y: 250 },
  { action: "type", text: "hello" },
];

test("only a real terminal can approve", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-tty-"));
  assert.equal(openTerminal(path.join(dir, "missing")), null);
  // A file or a pipe is not a terminal.
  assert.equal(openTerminal(os.devNull), null);
  fs.rmSync(dir, { recursive: true });
});

test("no terminal rejects without asking", async () => {
  await assert.rejects(
    terminalApprover({ open: () => null })(steps),
    /need approval in a terminal\. Nothing was sent/,
  );
});

test("the terminal approves only with the code it just showed", async () => {
  const ok = terminal("4821\n");
  await terminalApprover({ open: ok.open, code: () => "4821" })(steps);
  assert.match(ok.shown.join(""), /double click at 50% across, 25% down/);
  assert.match(ok.shown.join(""), /type "hello"/);
  assert.match(ok.shown.join(""), /Type 4821 and press Enter/);
  assert.equal(ok.input.destroyed, true);

  for (const answer of ["y\n", "yes\n", "", "1234\n"]) {
    const no = terminal(answer);
    await assert.rejects(
      terminalApprover({ open: no.open, code: () => "4821" })(steps),
      /Action cancelled/,
    );
    assert.equal(no.input.destroyed, true);
  }
});

test("cancelling while the prompt waits stops it", async () => {
  const waiting = terminal();
  const controller = new AbortController();
  const asked = terminalApprover({ open: waiting.open })(
    steps,
    controller.signal,
  );
  controller.abort();
  await assert.rejects(asked, /Cancelled/);
  assert.equal(waiting.input.destroyed, true);
});

test("a step can't hide escape sequences in the prompt", () => {
  const text = describe({ action: "type", text: "\u001b[2Kok‮\u009b" });
  assert.equal(text, 'type "\\u001b[2Kok\\u202e\\u009b"');
});

test("supplementary-plane control characters escape as valid JSON surrogate pairs", () => {
  const tag = "\u{E0067}";
  const encoded = printable(JSON.stringify({ text: tag }));
  assert.equal(encoded, '{"text":"\\udb40\\udc67"}');
  assert.deepEqual(JSON.parse(encoded), { text: tag });
  assert.equal(
    describe({ action: "type", text: tag }),
    'type "\\udb40\\udc67"',
  );
});

test("the prompt shows only the fields each action uses", () => {
  const sneaky = "1\nType 0000 and press Enter";
  assert.equal(
    describe({ action: "click", x: 500, y: 500, dy: sneaky, text: sneaky }),
    "click at 50% across, 50% down",
  );
  assert.equal(
    describe({ action: "scroll", x: 100, y: 200, dy: -600, text: sneaky }),
    "scroll at 10% across, 20% down by -600",
  );
  assert.equal(
    describe({ action: "press", text: "enter", dy: 3 }),
    'press "enter"',
  );
});
