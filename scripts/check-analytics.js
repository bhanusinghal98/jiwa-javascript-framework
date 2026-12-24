const { app } = require("electron");
const { createTransport } = require("../app/analytics");
const fs = require("node:fs"),
  path = require("node:path"),
  os = require("node:os");
app.setPath(
  "userData",
  fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-ga-test-")),
);
setTimeout(() => {
  console.error("No event captured");
  app.exit(1);
}, 22000);
app
  .whenReady()
  .then(async () => {
    const t = createTransport("test", async (r) => {
      const body = decodeURIComponent(r.url + " " + (await r.text()));
      console.log(
        "Captured locally",
        body.includes("desktop_open"),
        body.includes("desktop_os"),
        body.includes("G-HTC2XB1M3Q"),
      );
      if (body.includes("desktop_open") && body.includes("desktop_os"))
        setTimeout(() => app.exit(0), 100);
      return new Response(null, { status: 204 });
    });
    await t.send("desktop_open", {
      desktop_os: "Windows",
      desktop_version: require("../package.json").version,
    });
  })
  .catch((e) => {
    console.error(e);
    app.exit(1);
  });
