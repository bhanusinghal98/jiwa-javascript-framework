// Windows integration smoke: no input in the opened apps. Only close a
// newly-created, unchanged test window if there was no such app before.
const { setTimeout: wait } = require("node:timers/promises");
const assert = require("node:assert/strict");
const { Desktop } = require("../app/desktop-state");
const { frontApp } = require("../app/controls/front");
const { local, validate } = require("../app/commands");
const { openWindowsApp } = require("../app/windows-apps");
const { checkOpened } = require("../app/open-check");
const user = require("koffi").load("user32.dll");
const close = user.func(
  "int PostMessageW(uintptr_t, uint32_t, uintptr_t, intptr_t)",
);
const desktop = new Desktop();
async function run(phrase, kind, eligible, blank) {
  const existing = await desktop.fresh();
  const before = frontApp();
  const [step] = validate([local(phrase)]);
  assert.deepEqual(step, { action: "open", text: kind });
  const matches = (w) =>
    eligible.test(w.app) ||
    (kind === "clock" &&
      w.app === "applicationframehost.exe" &&
      blank.test(w.title));
  if (existing.some(matches)) {
    console.log("Skipped - already running", kind);
    return;
  }
  await openWindowsApp(kind);
  const result = await checkOpened(kind, {
    front: frontApp,
    before,
    timeout: 6500,
  });
  await wait(500);
  const found = (await desktop.fresh()).filter(
    (w) => matches(w) && !existing.some((old) => old.id === w.id),
  );
  console.log(
    kind,
    "foreground verified",
    result?.ok === true,
    "new windows",
    found.map((w) => [w.app, blank.test(w.title)]),
  );
  if (found.length === 1 && blank.test(found[0].title)) {
    const w = found[0];
    if (
      (await desktop.fresh()).some(
        (item) =>
          item.id === w.id && item.app === w.app && item.title === w.title,
      )
    )
      close(BigInt(w.id), 16, 0, 0);
  }
  assert.equal(found.length, 1);
  assert.equal(result?.ok, true);
  await wait(400);
}
(async () => {
  await require("../app/windows-apps").loadStoreApps();
  for (const args of [
    ...(require("../app/windows-apps").storeId("clock")
      ? [
          [
            "Clock kholo",
            "clock",
            /^(?:time|windowsalarms|clock)\.exe$/i,
            /^clock$/i,
          ],
        ]
      : []),
    [
      "mere system mein command prompt khol de",
      "cmd",
      /^(cmd|windowsterminal|conhost|openconsole)\.exe$/,
      /^(?:command prompt|(?:[a-z]:\\windows\\system32\\)?cmd\.exe)$/i,
    ],
    [
      "मेरे सिस्टम में पेंट खोल दो",
      "paint",
      /^(?:mspaint|paint)\.exe$/,
      /^(?:Untitled - )?Paint$/i,
    ],
  ]) {
    try {
      await run(...args);
    } catch (e) {
      console.error(e.message);
      process.exitCode = 1;
    }
  }
})();
