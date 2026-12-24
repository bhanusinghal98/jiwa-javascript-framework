const { app, BrowserWindow, dialog } = require("electron"),
  cp = require("node:child_process"),
  assert = require("node:assert/strict");
const wait = require("node:timers/promises").setTimeout;
app.setPath(
  "userData",
  require("fs").mkdtempSync(
    require("path").join(require("os").tmpdir(), "jiwa-seq-"),
  ),
);
for (const k of Object.keys(process.env))
  if (/API_KEY|^OPENSKY_/.test(k)) delete process.env[k];
function fail(e) {
  console.error(e);
  app.exit(1);
}
process.on("unhandledRejection", fail);
process.on("uncaughtException", fail);
const spawn = cp.spawn,
  calls = [];
cp.spawn = (path, args, ...rest) => {
  if (/(chrome|calc)\.exe$/i.test(path)) {
    calls.push(args[1] || "calc");
    const c = new (require("events").EventEmitter)();
    c.unref = () => {};
    process.nextTick(() =>
      args[1]?.endsWith("fail")
        ? c.emit("error", Error("simulated failure"))
        : c.emit("spawn"),
    );
    return c;
  }
  return spawn(path, args, ...rest);
};
dialog.showMessageBox = () => fail(Error("Unexpected approval dialog"));
require("../app/main");
setTimeout(() => fail(Error("timeout")), 18000).unref();
(async () => {
  await wait(2000);
  const find = (x) =>
    BrowserWindow.getAllWindows().find((w) =>
      w.webContents.getURL().endsWith(x),
    ).webContents;
  const hub = find("jiwa.html"),
    bar = find("bar.html");
  await hub.executeJavaScript("pilot.send('send','YouTube kholo')");
  await wait(350);
  for (const cmd of [
    "search for jazz",
    "calculator khol do",
    "open calculator",
  ]) {
    await bar.executeJavaScript(
      "sky.send('command'," + JSON.stringify(cmd) + ")",
    );
    await wait(750);
  }
  console.log(
    calls,
    await hub.executeJavaScript(
      "document.getElementById('feed').textContent.slice(0,450)",
    ),
  );
  assert.deepEqual(calls, [
    "https://www.youtube.com/",
    "https://www.youtube.com/results?search_query=jazz",
    "calc",
    "calc",
  ]);
  await hub.executeJavaScript(
    "pilot.send('send','YouTube par fail search karo')",
  );
  await hub.executeJavaScript("pilot.send('send','calculator khol do')");
  assert.equal(calls.length, 6);
  assert.equal(calls.at(-1), "calc");
  console.log("Chrome failure recovery passed");
  app.exit(0);
})().catch(fail);
