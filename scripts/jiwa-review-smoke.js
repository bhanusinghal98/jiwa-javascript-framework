// Run with node scripts/start.js scripts/jiwa-review-smoke.js
const { app, ipcMain } = require("electron");
const assert = require("node:assert/strict");
const { approve, reviewing } = require("../app/controls/review");
const { translate } = require("../app/i18n");

let failed = false;
function fail(error) {
  failed = true;
  console.error(error.stack);
  app.exit(1);
}
process.on("uncaughtException", fail);
app.on("window-all-closed", () => {});
app.whenReady().then(async () => {
  let starts = 0, closes = 0;
  const start = () => {
    starts++;
    return { close: () => closes++ };
  };
  for (const listen of [false, undefined, start]) {
    const controller = new AbortController();
    const timer = setTimeout(() => fail(new Error("Panel timeout")), 8000);
    let shown = false;
    ipcMain.once("opensky:painted", () => setImmediate(() => {
      assert.ok(shown && reviewing());
      assert.equal(starts, listen === start ? 1 : 0);
      controller.abort();
    }));
    const result = await approve(
      { step: { action: "press", text: "Enter" }, kind: "send", signal: controller.signal },
      (text, values) => translate("en", text, values),
      { listen, globalKeys: false, onVisible: value => { shown = value; } },
    );
    clearTimeout(timer);
    assert.equal(result, false);
    assert.equal(reviewing(), false);
    assert.equal(closes, starts);
    console.log("PASS painted + cancelled", typeof listen);
  }
  app.exit(failed ? 1 : 0);
}).catch(fail);
