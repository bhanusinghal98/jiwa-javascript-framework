const { test } = require("node:test");
const assert = require("node:assert/strict");
const { analytics, payload, allowed } = require("../app/analytics");
for (const platform of ["win32", "darwin"]) {
  test(
    platform + " analytics are opt-in, revocable and do not transmit free text",
    async (t) => {
      t.mock.timers.enable({ apis: ["setInterval"] });
      let saved,
        active = false,
        cleared = false;
      const events = [];
      const opts = {
        platform,
        version: "0.5.0",
        active: () => active,
        save: (value) => {
          saved = value;
        },
        open: () => ({
          send: async (name, params) => events.push([name, params]),
          close: (clear) => {
            cleared = clear;
          },
        }),
      };
      const m = analytics(opts);
      m.start(null);
      m.send("desktop_open");
      assert.equal(events.length, 0);
      m.toggle(true);
      m.toggle(true);
      assert.equal(events.length, 2);
      m.send("voice_started", "gemini");
      m.send("command_started", "private prompt");
      m.send("private prompt");
      assert.equal(events[2][1].provider_group, "gemini");
      assert.equal(events[3][1].provider_group, "other");
      assert.equal(
        events[3][1].desktop_os,
        platform === "darwin" ? "macOS" : "Windows",
      );
      assert.ok(!JSON.stringify(events).includes("private prompt"));
      t.mock.timers.tick(60000);
      assert.equal(events.length, 4);
      active = true;
      t.mock.timers.tick(60000);
      assert.equal(events.at(-1)[0], "active_minute");
      m.end();
      assert.equal(events.at(-1)[0], "desktop_close");
      const next = analytics({ ...opts, version: "0.6.0" });
      next.start(saved);
      assert.equal(events.at(-1)[0], "update_installed");
      const count = events.length;
      await next.toggle(false);
      assert.equal(saved, null);
      assert.ok(cleared);
      t.mock.timers.tick(120000);
      next.send("voice_started", "google");
      assert.equal(events.length, count);
    },
  );
}
test("analytics allowlist rejects wrong hosts, streams and unknown actions", () => {
  const url = "https://www.google-analytics.com/g/collect?tid=G-HTC2XB1M3Q";
  assert.ok(allowed(url));
  for (const bad of [
    url.replace("www", "fake"),
    url.replace("https", "http"),
    url + "X",
    url.replace("collect", "other"),
  ])
    assert.equal(allowed(bad), false);
  assert.equal(payload("custom_event", "win32", "0.5.0"), undefined);
});
