const { test } = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { local, validate, tool } = require("../app/commands");
const { openWindowsApp } = require("../app/windows-apps");
const { launchRequest } = require("../app/commands");
const { hostedConsole, checkOpened } = require("../app/open-check");

test("exact spoken Windows app names and aliases resolve without OS search", () => {
  for (const [text, name] of [
    ["mere system mein command prompt khol de", "cmd"],
    ["Jiwa, mere PC pe C M D open karo", "cmd"],
    ["कमांड प्रॉम्प्ट खोल दो।", "cmd"],
    ["मेरे सिस्टम में पेंट खोल दो", "paint"],
    ["MS Paint ko open kar de", "paint"],
    ["open Microsoft Paint", "paint"],
    ["Launch Windows Terminal", "terminal"],
    ["Open the task manager", "taskmanager"],
    ["वी एस कोड खोलो", "vscode"],
    ["V S Code kholo", "vscode"],
    ["snipping tool open kar do", "snippingtool"],
  ])
    assert.deepEqual(
      local(text, "auto", "win32"),
      { action: "open", text: name },
      text,
    );
  for (const s of [
    "cmd mat kholo",
    "open cmd /c notepad",
    "don't open Paint",
    "open paint.exe /x",
    "please don't open cmd",
    "command prompt kholna mat",
    "C:\\Windows\\System32\\cmd.exe kholo",
  ])
    assert.equal(local(s, "auto", "win32"), undefined, s);
  assert.deepEqual(
    local("likho Paint kholo aur Chrome kholo", "auto", "win32"),
    { action: "type", text: "Paint kholo aur Chrome kholo" },
  );
});

test("compound launches preserve the remaining task as written", () => {
  for (const input of [
    "VS Code kholo aur ",
    "Open VS Code, then ",
    "VS Code khol ke ",
    "VS Code open karke ",
    "वी एस कोड खोलकर ",
    "VS Code खोलो, ",
  ]) {
    const remaining =
      'File MyTest.js banao aur usme "Hi and Bye" likho. Phir save karo.';
    assert.deepEqual(
      launchRequest(input + remaining, "auto", "win32"),
      { step: { action: "open", text: "vscode" }, remaining },
      input,
    );
  }
  assert.equal(
    launchRequest("type open Paint and type Hello", "auto", "win32"),
    undefined,
  );
});

test("Store names require unique packaged registrations and never accept paths", () => {
  const { indexStoreApps } = require("../app/windows-apps");
  const AppID = "Microsoft.WindowsAlarms_8wekyb3d8bbwe!App";
  const apps = indexStoreApps([
    { Name: "Clock", AppID },
    { Name: "Duplicate", AppID },
    { Name: "duplicate", AppID },
    { Name: "App", AppID: "C:\\bad.exe" },
    { Name: "Bad", AppID: AppID + " /q" },
    { Name: "cmd", AppID },
  ]);
  assert.equal(apps.get("clock").id, AppID);
  for (const key of ["duplicate", "app", "bad", "cmd"])
    assert.ok(!apps.get(key));
});

test("a Terminal window alone cannot verify Command Prompt", async () => {
  const id = "WindowsTerminal.exe";
  for (const [title, ok] of [
    ["C:\\Windows\\System32\\cmd.exe", true],
    ["Command Prompt", true],
    ["PowerShell", false],
    ["Work", false],
  ]) {
    const result = await checkOpened("cmd", {
      platform: "win32",
      front: () => ({ id, console: hostedConsole(id, title) }),
      timeout: 0,
    });
    assert.equal(result.ok, ok);
  }
  assert.equal(hostedConsole("chrome.exe", "Command Prompt"), undefined);
});

test("only Windows advertises and accepts these installed apps", () => {
  const names =
    tool.parameters.properties.steps.items.properties.text.description
      .split(": ")[1]
      .split(", ");
  for (const [label, name] of [
    ["Microsoft Edge", "edge"],
    ["WhatsApp", "whatsapp"],
    ["Microsoft Excel", "excel"],
    ["Word", "word"],
    ["Microsoft Teams", "teams"],
    ["VS Code", "vscode"],
    ["Visual Studio Code", "vscode"],
  ]) {
    const input = "Open up my " + label + " app";
    const step = { action: "open", text: name };
    assert.deepEqual(local(input, "en", "win32"), step);
    assert.deepEqual(local("open " + name, "en", "win32"), step);
    for (const platform of ["darwin", "linux"])
      assert.equal(local("open " + name, "en", platform), undefined);
    assert.equal(names.includes(name), process.platform === "win32");
    const proposed = [{ action: "open", text: label }];
    if (process.platform === "win32")
      assert.deepEqual(validate(proposed), [step]);
    else assert.throws(() => validate(proposed), /Unsupported app/);
  }
});

test("paths, extra arguments and Store IDs cannot become launch commands", async () => {
  for (const text of [
    "word /m",
    "edge https://example.org",
    "word and type hello",
    "excel.exe",
    "C:\\Apps\\Code.exe",
    "shell:AppsFolder\\other!App",
    "whatsapp:",
    "__proto__",
  ]) {
    assert.equal(local("open " + text, "en", "win32"), undefined);
    assert.throws(
      () => validate([{ action: "click" }, { action: "open", text }]),
      /Unsupported app/,
    );
    await assert.rejects(
      openWindowsApp(text, { run: assert.fail }),
      /Unsupported app/,
    );
  }
});

const env = {
  ProgramFiles: "C:\\Program Files",
  "ProgramFiles(x86)": "C:\\Program Files (x86)",
  LOCALAPPDATA: "D:\\Profile",
  SystemRoot: "C:\\Windows",
  PATH: "C:\\Other",
};
test("Command Prompt uses an interactive console and cannot accept user arguments", async () => {
  const started = [];
  const opts = {
    env,
    exists: () => true,
    consoleLaunch: (...args) => started.push(args),
    run: assert.fail,
  };
  await openWindowsApp("cmd", opts);
  assert.deepEqual(started, [
    ["C:\\Windows\\System32\\cmd.exe", ["/d"], "C:\\Windows"],
  ]);
  await assert.rejects(openWindowsApp("cmd /c help", opts), /Unsupported app/);
  assert.equal(started.length, 1);
});
test("Paint selects its registered package or legacy System32 executable", async () => {
  for (const packaged of [true, false])
    await openWindowsApp("paint", {
      env,
      exists: () => true,
      installed: () => packaged,
      run: packaged
        ? launch("C:\\Windows\\explorer.exe", [
            "shell:AppsFolder\\Microsoft.Paint_8wekyb3d8bbwe!App",
          ])
        : launch("C:\\Windows\\System32\\mspaint.exe"),
    });
});
function launch(file, args = []) {
  return (actual, argv, options) => {
    assert.equal(actual, file);
    assert.deepEqual(argv, args);
    assert.equal(options.shell, false);
    const child = new EventEmitter();
    child.unref = () => {};
    queueMicrotask(() => child.emit("spawn"));
    return child;
  };
}
test("Edge, Office and VS Code use fixed executable paths with no arguments", async () => {
  for (const [name, file] of [
    [
      "edge",
      "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    ],
    [
      "word",
      "C:\\Program Files\\Microsoft Office\\root\\Office16\\WINWORD.EXE",
    ],
    ["excel", "C:\\Program Files (x86)\\Microsoft Office\\Office16\\EXCEL.EXE"],
    ["vscode", "D:\\Profile\\Programs\\Microsoft VS Code\\Code.exe"],
  ])
    await openWindowsApp(name, {
      env,
      exists: (path) => path === file,
      run: launch(file),
    });
});

test("Store apps require registration and launch only by their fixed identifier", async () => {
  const explorer = "C:\\Windows\\explorer.exe";
  for (const [name, id] of [
    ["whatsapp", "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App"],
    ["teams", "MSTeams_8wekyb3d8bbwe!MSTeams"],
  ]) {
    const exists = (path) => path === explorer;
    await openWindowsApp(name, {
      env,
      exists,
      installed: (family) => family === id.split("!")[0],
      run: launch(explorer, ["shell:AppsFolder\\" + id]),
    });
    await assert.rejects(
      openWindowsApp(name, {
        env,
        exists,
        installed: () => false,
        run: assert.fail,
      }),
      /was not found/,
    );
  }
});

test("missing files and invalid install folders never fall back to PATH", async () => {
  for (const root of [
    "",
    "relative",
    "C:relative",
    "\\\\server\\share",
    "D:\\Apps\\..",
  ]) {
    await assert.rejects(
      openWindowsApp("edge", {
        env: { ProgramFiles: root, PATH: env.PATH },
        exists: assert.fail,
        run: assert.fail,
      }),
      /was not found/,
    );
  }
  await assert.rejects(
    openWindowsApp("word", { env, exists: () => false, run: assert.fail }),
    /was not found/,
  );
});

test("launch errors omit local paths and never try another program", async () => {
  let attempts = 0;
  await assert.rejects(
    openWindowsApp("vscode", {
      env,
      exists: () => true,
      run(file) {
        attempts++;
        const child = new EventEmitter();
        queueMicrotask(() => child.emit("error", Error("spawn " + file)));
        return child;
      },
    }),
    { message: "Could not open VS Code." },
  );
  assert.equal(attempts, 1);
});

test("package lookup errors omit system details", async () => {
  await assert.rejects(
    openWindowsApp("teams", {
      env,
      installed() {
        throw Error("private installation path");
      },
      run: assert.fail,
    }),
    { message: "Could not check whether Teams is installed." },
  );
});

test(
  "Windows can query a package without starting Explorer",
  {
    skip: process.platform !== "win32",
  },
  async () => {
    // No launch root, whether or not the package is registered.
    await assert.rejects(
      openWindowsApp("whatsapp", {
        env: {},
        exists: assert.fail,
        run: assert.fail,
      }),
      /was not found/,
    );
  },
);
