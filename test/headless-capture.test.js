const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const { createScreen, fit, region } = require("../app/headless/capture");

const image = Buffer.from("not really an image");
const b64 = image.toString("base64");

function fake(reply) {
  const calls = [];
  const exec = async (file, args) => {
    calls.push([file, ...args]);
    return reply(file, args);
  };
  return { calls, exec };
}

test("scale the longest side to 1440 and keep crops inside the screen", () => {
  assert.deepEqual(fit(2560, 1600), { width: 1440, height: 900 });
  assert.deepEqual(fit(1080, 1920), { width: 810, height: 1440 });
  assert.deepEqual(fit(1280, 800), { width: 1280, height: 800 });
  assert.deepEqual(region({ x: 500, y: 250, w: 500, h: 500 }, 1280, 800), {
    x: 640,
    y: 200,
    width: 640,
    height: 400,
  });
  assert.deepEqual(region({ x: 990, y: 999, w: 500, h: 500 }, 1280, 800), {
    x: 1267,
    y: 799,
    width: 13,
    height: 1,
  });
});

test("X11 reads geometry and pointer with xdotool and grabs with ffmpeg", async () => {
  const { calls, exec } = fake((file, args) => {
    if (args[0] === "getdisplaygeometry") return Buffer.from("2560 1600\n");
    if (args[0] === "getmouselocation")
      return Buffer.from("X=12\nY=345\nSCREEN=0\nWINDOW=99\n");
    if (args[0] === "getactivewindow") return Buffer.from("12582919\n");
    return image;
  });
  const screen = createScreen({
    platform: "linux",
    env: { DISPLAY: ":1" },
    exec,
  });
  assert.deepEqual(await screen.bounds(), {
    x: 0,
    y: 0,
    width: 2560,
    height: 1600,
  });
  assert.deepEqual(await screen.cursor(), { x: 12, y: 345 });
  assert.equal(await screen.focus(), "12582919");
  assert.equal(await screen.frame(), "data:image/jpeg;base64," + b64);
  const frame = calls.at(-1);
  assert.equal(frame[0], "ffmpeg");
  assert.deepEqual(
    frame.slice(frame.indexOf("-video_size"), frame.indexOf("-video_size") + 4),
    ["-video_size", "2560x1600", "-i", ":1+0,0"],
  );
  assert.ok(frame.includes("scale=1440:900"));
  assert.deepEqual(frame.slice(-3), ["-f", "mjpeg", "-"]);
  assert.equal(
    await screen.crop({ x: 500, y: 500, w: 250, h: 100 }),
    "data:image/png;base64," + b64,
  );
  const crop = calls.at(-1);
  assert.equal(crop[crop.indexOf("-video_size") + 1], "640x160");
  assert.equal(crop[crop.indexOf("-i") + 1], ":1+1280,800");
  assert.deepEqual(crop.slice(-5), ["-c:v", "png", "-f", "image2pipe", "-"]);
});

test("X11 refuses plain Wayland, a missing display and unreadable output", async () => {
  assert.throws(
    () => createScreen({ platform: "linux", env: { WAYLAND_DISPLAY: "w" } }),
    /Hyprland or an X11 session/,
  );
  assert.throws(() => createScreen({ platform: "linux", env: {} }), /DISPLAY/);
  const screen = createScreen({
    platform: "linux",
    env: { DISPLAY: ":0" },
    exec: async () => Buffer.from("garbage"),
  });
  await assert.rejects(screen.bounds(), /X11 screen/);
  await assert.rejects(screen.cursor(), /X11 pointer/);
  assert.throws(() => createScreen({ platform: "aix" }), /not supported/);
});

test("Hyprland reuses the driver geometry and scales grim output", async () => {
  const output = {
    name: "DP-2",
    x: 100,
    y: 50,
    width: 3840,
    height: 2160,
    scale: 1.5,
    transform: 0,
  };
  const { calls, exec } = fake((file, args) => {
    if (args.includes("monitors")) return Buffer.from(JSON.stringify([output]));
    if (args.includes("cursorpos")) return Buffer.from('{"x":300,"y":400}');
    if (args.includes("activewindow"))
      return Buffer.from('{"address":"0x5f1c2e0","title":"x"}');
    return image;
  });
  const screen = createScreen({
    platform: "linux",
    env: { HYPRLAND_INSTANCE_SIGNATURE: "t", WAYLAND_DISPLAY: "wayland-1" },
    exec,
  });
  assert.deepEqual(await screen.bounds(), {
    x: 100,
    y: 50,
    width: 2560,
    height: 1440,
  });
  assert.deepEqual(await screen.cursor(), { x: 300, y: 400 });
  assert.equal(await screen.focus(), "0x5f1c2e0");
  assert.equal(await screen.frame(), "data:image/jpeg;base64," + b64);
  assert.deepEqual(calls.at(-1), [
    "grim",
    "-o",
    "DP-2",
    "-s",
    "0.5625",
    "-t",
    "jpeg",
    "-q",
    "78",
    "-",
  ]);
  assert.equal(
    await screen.crop({ x: 500, y: 0, w: 500, h: 500 }),
    "data:image/png;base64," + b64,
  );
  assert.deepEqual(calls.at(-1), [
    "grim",
    "-g",
    "1380,50 1280x720",
    "-t",
    "png",
    "-l",
    "1",
    "-",
  ]);
});

function pngHeader(width, height) {
  const b = Buffer.alloc(24);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function macExec(width, height) {
  const files = [];
  return fake((file, args) => {
    const out = args.at(-1);
    files.push(out);
    if (file.endsWith("screencapture"))
      fs.writeFileSync(out, pngHeader(width, height));
    else fs.writeFileSync(out, image);
    return Buffer.alloc(0);
  });
}

test("macOS uses CoreGraphics points and resizes with sips only when needed", async () => {
  const native = {
    bounds: () => ({ x: 0, y: 0, width: 1512, height: 982 }),
    cursor: () => ({ x: 10.4, y: 20.6 }),
  };
  const retina = macExec(3024, 1964);
  const screen = createScreen({
    platform: "darwin",
    native,
    exec: retina.exec,
  });
  assert.deepEqual(await screen.bounds(), {
    x: 0,
    y: 0,
    width: 1512,
    height: 982,
  });
  assert.deepEqual(await screen.cursor(), { x: 10, y: 21 });
  assert.equal(await screen.frame(), "data:image/jpeg;base64," + b64);
  const [shot, sips] = retina.calls;
  assert.deepEqual(shot.slice(0, 6), [
    "/usr/sbin/screencapture",
    "-x",
    "-m",
    "-t",
    "png",
    shot[5],
  ]);
  assert.deepEqual(sips.slice(0, 8), [
    "/usr/bin/sips",
    "-s",
    "format",
    "jpeg",
    "-s",
    "formatOptions",
    "78",
    "-Z",
  ]);
  assert.equal(sips[8], "1440");
  assert.ok(!fs.existsSync(shot[5]), "temporary files are removed");

  const small = macExec(1280, 800);
  await createScreen({ platform: "darwin", native, exec: small.exec }).frame();
  assert.ok(!small.calls[1].includes("-Z"));

  assert.equal(
    await screen.crop({ x: 500, y: 500, w: 100, h: 100 }),
    "data:image/png;base64," + pngHeader(3024, 1964).toString("base64"),
  );
  assert.deepEqual(retina.calls.at(-1).slice(0, 4), [
    "/usr/sbin/screencapture",
    "-x",
    "-R",
    "756,491,151,98",
  ]);
});

test("Windows captures through one PowerShell call in physical pixels", async () => {
  const native = {
    bounds: () => ({ x: 0, y: 0, width: 2880, height: 1800 }),
    cursor: () => ({ x: 7, y: 8 }),
  };
  const { calls, exec } = fake(() => Buffer.from(b64 + "\r\n"));
  const screen = createScreen({ platform: "win32", native, exec });
  assert.deepEqual(await screen.bounds(), {
    x: 0,
    y: 0,
    width: 2880,
    height: 1800,
  });
  assert.deepEqual(await screen.cursor(), { x: 7, y: 8 });
  assert.equal(await screen.frame(), "data:image/jpeg;base64," + b64);
  const [file, ...args] = calls[0];
  assert.equal(file, "powershell.exe");
  assert.deepEqual(args.slice(0, 3), [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
  ]);
  assert.match(args[3], /SetProcessDPIAware\(\)/);
  assert.match(args[3], /Quality,\[long\]78/);
  assert.match(args[3], /1440/);

  assert.equal(
    await screen.crop({ x: 12.5, y: 0, w: 500, h: 250 }),
    "data:image/png;base64," + b64,
  );
  assert.match(calls[1][4], /\$s\.Width\*12\.5\/1000/);
  assert.match(calls[1][4], /ImageFormat\]::Png/);
  await assert.rejects(
    screen.crop({ x: "1;Remove-Item C:\\", y: 0, w: 1, h: 1 }),
    /Invalid crop/,
  );
  assert.equal(calls.length, 2);
  const broken = createScreen({
    platform: "win32",
    native,
    exec: async () => Buffer.from("Exception: access denied"),
  });
  await assert.rejects(broken.frame(), /No screen image/);
});

test("a capture cancelled during setup starts no capture helper", async () => {
  const setups = {
    x11: { env: { DISPLAY: ":1" }, slow: "getdisplaygeometry" },
    hyprland: {
      env: { HYPRLAND_INSTANCE_SIGNATURE: "t", WAYLAND_DISPLAY: "w" },
      slow: "monitors",
    },
  };
  for (const { env, slow } of Object.values(setups))
    for (const take of [
      (s, signal) => s.frame(signal),
      (s, signal) => s.crop({ x: 0, y: 0, w: 500, h: 500 }, signal),
    ]) {
      let release;
      const { calls, exec } = fake(async (file, args) => {
        if (!args.includes(slow)) return image;
        await new Promise((resolve) => (release = resolve));
        return Buffer.from(
          slow === "monitors"
            ? JSON.stringify([
                {
                  name: "DP-1",
                  x: 0,
                  y: 0,
                  width: 1920,
                  height: 1080,
                  scale: 1,
                  transform: 0,
                },
              ])
            : "1920 1080\n",
        );
      });
      const screen = createScreen({ platform: "linux", env, exec });
      const controller = new AbortController();
      const capture = take(screen, controller.signal);
      while (!release) await new Promise((resolve) => setImmediate(resolve));
      controller.abort();
      release();
      await assert.rejects(capture, /Cancelled/);
      assert.equal(calls.length, 1);
    }
});
