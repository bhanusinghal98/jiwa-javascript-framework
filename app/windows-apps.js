const { spawn } = require("node:child_process");
const { once } = require("node:events");
const { statSync, realpathSync } = require("node:fs");
const { win32: path } = require("node:path");

const office = (exe) => [
  "Microsoft Office/root/Office16/" + exe,
  "Microsoft Office/Office16/" + exe,
];
const apps = {
  androidstudio: {
    label: "Android Studio",
    paths: [
      "Android/Android Studio/bin/studio64.exe",
      "Android/Android Studio/bin/studio.exe",
    ],
    user: "Android/android-studio/bin/studio64.exe",
  },
  cmd: { label: "Command Prompt", system: "System32/cmd.exe", args: ["/d"] },
  paint: {
    label: "Paint",
    id: "Microsoft.Paint_8wekyb3d8bbwe!App",
    system: "System32/mspaint.exe",
  },
  terminal: {
    label: "Windows Terminal",
    id: "Microsoft.WindowsTerminal_8wekyb3d8bbwe!App",
  },
  powershell: {
    label: "Windows PowerShell",
    system: "System32/WindowsPowerShell/v1.0/powershell.exe",
    args: ["-NoProfile"],
  },
  taskmanager: { label: "Task Manager", system: "System32/Taskmgr.exe" },
  snippingtool: {
    label: "Snipping Tool",
    id: "Microsoft.ScreenSketch_8wekyb3d8bbwe!App",
    system: "System32/SnippingTool.exe",
  },
  powerpoint: { label: "PowerPoint", paths: office("POWERPNT.EXE") },
  outlook: { label: "Outlook", paths: office("OUTLOOK.EXE") },
  firefox: { label: "Firefox", paths: ["Mozilla Firefox/firefox.exe"] },
  brave: {
    label: "Brave",
    paths: ["BraveSoftware/Brave-Browser/Application/brave.exe"],
    user: "BraveSoftware/Brave-Browser/Application/brave.exe",
  },
  vlc: { label: "VLC", paths: ["VideoLAN/VLC/vlc.exe"] },
  edge: {
    label: "Microsoft Edge",
    paths: ["Microsoft/Edge/Application/msedge.exe"],
  },
  word: { label: "Word", paths: office("WINWORD.EXE") },
  excel: { label: "Excel", paths: office("EXCEL.EXE") },
  vscode: {
    label: "VS Code",
    paths: ["Microsoft VS Code/Code.exe"],
    user: "Programs/Microsoft VS Code/Code.exe",
  },
  whatsapp: {
    label: "WhatsApp",
    id: "5319275A.WhatsAppDesktop_cv1g1gvanyjgm!App",
  },
  teams: { label: "Teams", id: "MSTeams_8wekyb3d8bbwe!MSTeams" },
};
const windowsApps = Object.freeze(Object.keys(apps));

// Only names from Windows' local AppsFolder are eligible. Never take a path
// or command-line argument from a transcript, a provider or a shortcut.
let storeApps = new Map();
let desktopApps = new Map();
const displayName = (value) => value.trim().toLowerCase().replace(/\s+/g, " ");
function indexDesktopApps(rows) {
  const index = new Map();
  for (const { Name, Target, Arguments: args } of rows) {
    if (typeof Name !== "string") continue;
    const key = displayName(Name);
    if (
      !/^[\p{L}\d][\p{L}\p{M}\d .()+&_-]{0,88}$/u.test(key) ||
      /(?:\.exe$|\b(?:uninstall|remove|repair|setup|installer|update|reset)\b)/i.test(
        key,
      )
    )
      continue;
    const valid =
      typeof Target === "string" &&
      !args &&
      /^[a-z]:\\[^:"<>|?*\p{C}]+\.exe$/iu.test(Target) &&
      path.normalize(Target) === Target &&
      !/\\(?:temp|downloads|recycle\.bin)\\|\\(?:cmd|powershell|pwsh|wscript|cscript|mshta|rundll32|msiexec|regsvr32|explorer|setup|unins\w*|uninstall\w*)\.exe$/i.test(
        Target,
      );
    // Collapse identical shortcuts, never pick between unrelated installs.
    if (
      !valid ||
      (index.has(key) &&
        index.get(key)?.file.toLowerCase() !== Target.toLowerCase())
    )
      index.set(key, null);
    else index.set(key, { label: Name, file: Target });
  }
  return index;
}
function indexStoreApps(rows) {
  const index = new Map();
  for (const { Name, AppID } of rows) {
    if (typeof Name !== "string" || typeof AppID !== "string") continue;
    const key = Name.trim().toLowerCase().replace(/\s+/g, " ");
    if (
      !/^[\p{L}\d][\p{L}\p{M}\d -]{1,74}$/u.test(key) ||
      Object.hasOwn(apps, key)
    )
      continue;
    const packaged = /^[a-z0-9.-]+_[a-z0-9]{13}![a-z0-9.-]+$/i.test(AppID);
    if (index.has(key) || !packaged) index.set(key, null);
    else index.set(key, { label: Name, id: AppID });
  }
  return index;
}
let loading,
  refreshed = 0;
function loadStoreApps() {
  if (loading) return loading;
  refreshed = Date.now();
  loading = readApplications().finally(() => {
    loading = null;
  });
  return loading;
}
function refreshApplications() {
  if (Date.now() - refreshed > 60000) void loadStoreApps();
}
function readApplications() {
  const {
    SystemRoot,
    USERPROFILE,
    APPDATA,
    LOCALAPPDATA,
    TEMP,
    TMP,
    ProgramData,
  } = process.env;
  const bin = path.join(SystemRoot, "System32", "WindowsPowerShell", "v1.0");
  return new Promise((resolve) => {
    require("node:child_process").execFile(
      path.join(bin, "powershell.exe"),
      [
        "-NoLogo",
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        String.raw`[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
$folder=(New-Object -ComObject Shell.Application).NameSpace('shell:AppsFolder')
if (!$folder) { exit 1 }
$rows = foreach ($item in $folder.Items()) {
  [pscustomobject]@{Name=$item.Name; AppID=$item.Path;
    Target=$item.ExtendedProperty('System.Link.TargetParsingPath');
    Arguments=$item.ExtendedProperty('System.Link.Arguments')}
}
ConvertTo-Json -InputObject @($rows) -Compress`,
      ],
      {
        cwd: bin,
        windowsHide: true,
        timeout: 10000,
        env: {
          SystemRoot,
          WINDIR: SystemRoot,
          USERPROFILE,
          APPDATA,
          LOCALAPPDATA,
          TEMP,
          TMP,
          ProgramData,
          ProgramFiles: process.env.ProgramFiles,
          "ProgramFiles(x86)": process.env["ProgramFiles(x86)"],
          PSModulePath: path.join(bin, "Modules"),
          PATH: bin,
        },
      },
      (err, data) => {
        if (!err)
          try {
            const rows = JSON.parse(data);
            const installed = indexDesktopApps(rows);
            storeApps = indexStoreApps(rows);
            desktopApps = installed;
          } catch {}
        resolve();
      },
    );
  });
}
const storeId = (name) =>
  storeApps.get(name)?.id ||
  (Object.hasOwn(apps, name) ? apps[name].id : undefined);
const installedPath = (name) => desktopApps.get(name)?.file;
const isWindowsApp = (name) =>
  windowsApps.includes(name) || !!storeId(name) || !!installedPath(name);

function isFile(file) {
  try {
    // Do not follow an install directory or executable redirected elsewhere.
    return (
      statSync(file).isFile() &&
      realpathSync.native(file).toLowerCase() === file.toLowerCase()
    );
  } catch {
    return false;
  }
}

let getPackages;
function registered(family) {
  // A size query checks registration for this user without listing their apps.
  getPackages ??= require("koffi")
    .load("kernel32.dll")
    .func(
      "int GetPackagesByPackageFamily(const char16_t *, void *, void *, void *, void *)",
    );
  const count = Buffer.alloc(4);
  const result = getPackages(family, count, null, Buffer.alloc(4), null);
  return result === 122 && count.readUInt32LE() > 0; // ERROR_INSUFFICIENT_BUFFER
}

// Detached Node processes have no console. Windows creates an interactive
// console for this fixed executable, with no user-provided command line.
function launchConsole(file, args, home) {
  const open = require("koffi")
    .load("shell32.dll")
    .func(
      "intptr_t ShellExecuteW(void *, const char16_t *, const char16_t *, const char16_t *, const char16_t *, int)",
    );
  if (open(null, "open", file, args.join(" "), home, 1) <= 32)
    throw Error("Console launch failed");
}
// No PATH search. Recheck that the file exists and has not been redirected.
async function openWindowsApp(
  name,
  {
    env = process.env,
    exists = isFile,
    installed = registered,
    run = spawn,
    consoleLaunch = launchConsole,
    browserURL,
  } = {},
) {
  if (!isWindowsApp(name)) throw Error("Unsupported app");
  const app = Object.hasOwn(apps, name)
    ? apps[name]
    : storeApps.get(name) || desktopApps.get(name);
  const candidates = [];
  const add = (root, relative) => {
    if (/^[a-z]:[\\/]/i.test(root) && !root.split(/[\\/]/).includes(".."))
      candidates.push(path.join(root, relative));
  };
  const args = [...(app.args || [])];
  if (browserURL !== undefined) {
    if (
      !["brave", "firefox", "edge"].includes(name) ||
      typeof browserURL !== "string" ||
      !(
        browserURL === "about:blank" ||
        /^https:\/\/[a-z0-9.-]+\/[a-z0-9./_-]*$/i.test(browserURL)
      )
    )
      throw Error("Invalid browser workspace.");
    args.push(name === "firefox" ? "-new-window" : "--new-window", browserURL);
  }
  if (app.id) {
    try {
      if (installed(app.id.split("!")[0])) add(env.SystemRoot, "explorer.exe");
    } catch {
      throw Error("Could not check whether " + app.label + " is installed.");
    }
  }
  if (app.system) add(env.SystemRoot, app.system);
  if (app.paths) {
    for (const root of new Set([
      env.ProgramFiles,
      env.ProgramW6432,
      env["ProgramFiles(x86)"],
    ]))
      for (const relative of app.paths) add(root, relative);
    if (app.user) add(env.LOCALAPPDATA, app.user);
  }
  if (app.file) candidates.push(app.file);
  if (app.paths && desktopApps.get(displayName(app.label))?.file)
    candidates.push(desktopApps.get(displayName(app.label)).file);
  const file = candidates.find(exists);
  if (!file)
    throw Error(
      app.label + " was not found in a standard Windows installation.",
    );
  try {
    if (app.id && path.basename(file).toLowerCase() === "explorer.exe")
      args.push("shell:AppsFolder\\" + app.id);
    if (name === "cmd" || name === "powershell")
      return consoleLaunch(file, args, env.USERPROFILE || env.SystemRoot);
    const child = run(file, args, {
      detached: true,
      stdio: "ignore",
      shell: false,
      ...(app.file || name === "androidstudio"
        ? { cwd: path.dirname(file) }
        : {}),
    });
    await once(child, "spawn");
    child.unref();
  } catch {
    // A spawn error can contain the user's full installation path.
    throw Error("Could not open " + app.label + ".");
  }
}

module.exports = {
  windowsApps,
  openWindowsApp,
  loadStoreApps,
  indexStoreApps,
  storeId,
  isWindowsApp,
  installedPath,
  indexDesktopApps,
  refreshApplications,
};
