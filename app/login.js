const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const LOGIN_FLAG = "--login";
const unavailable = "Start at login is available in the installed app.";
const marker = "X-Opensky-Managed=true";

// Quote one Exec argument for a desktop entry. The freedesktop spec reserves
// backslash, quotes, backticks and dollar signs inside quotes, and every
// percent sign must be doubled wherever it appears.
function quote(value) {
  if (/[\u0000-\u001f]/.test(value))
    throw Error("Unsupported character in the login path.");
  return (
    '"' + value.replace(/[\\"`$]/g, (c) => "\\" + c).replaceAll("%", "%%") + '"'
  );
}

// A desktop entry string removes backslash escapes before Exec unquotes each
// argument, so the argument escapes need one more level on disk.
function entryValue(value) {
  return value.replaceAll("\\", "\\\\");
}

// The autostart entry starts Opensky the same way a launcher would. An
// AppImage runs from its temporary mount, so prefer the file the user keeps.
function command(execPath, defaultApp, argv, env) {
  const parts = [env.APPIMAGE || execPath];
  // The entry is always a POSIX path. path.resolve would prepend a drive
  // letter when the tests run on Windows.
  if (defaultApp && argv[1]) parts.push(path.posix.resolve(argv[1]));
  return parts.map(quote).join(" ") + " " + LOGIN_FLAG;
}

// Sessions honor these two keys when deciding whether to start an entry.
function disabled(text) {
  return text.split("\n").some((line) => {
    const [key, value = ""] = line.split("=").map((part) => part.trim());
    return (
      (key === "Hidden" && /^(true|1)$/i.test(value)) ||
      (key === "X-GNOME-Autostart-enabled" && /^(false|0)$/i.test(value))
    );
  });
}

function owned(text) {
  return text.split("\n").some((line) => line.trim() === marker);
}

class Login {
  constructor({
    app,
    platform = process.platform,
    env = process.env,
    execPath = process.execPath,
    argv = process.argv,
    defaultApp = process.defaultApp,
    home = env.HOME || os.homedir(),
  } = {}) {
    Object.assign(this, { app, platform, env, execPath, argv, defaultApp });
    const config =
      env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME)
        ? env.XDG_CONFIG_HOME
        : path.join(home, ".config");
    this.file = path.join(config, "autostart", "opensky.desktop");
  }
  available() {
    if (this.platform === "linux") return true;
    return (
      (this.platform === "darwin" || this.platform === "win32") &&
      !!this.app?.isPackaged
    );
  }
  // A login launch may arrive as a flag or, on macOS, as a login item open.
  launchedAtLogin() {
    if (this.argv.includes(LOGIN_FLAG)) return true;
    if (this.platform !== "darwin" || !this.available()) return false;
    return !!this.app.getLoginItemSettings().wasOpenedAtLogin;
  }
  // Windows matches a Run entry by its executable and arguments, so read with
  // the same pair used to write it.
  settings() {
    return this.platform === "win32"
      ? { path: this.execPath, args: [LOGIN_FLAG] }
      : undefined;
  }
  // Only a regular file with our marker belongs to Opensky. Symlinks and other
  // people's entries stay untouched, so a custom Exec or an unrelated file is
  // never deleted or overwritten.
  entry() {
    let stat;
    try {
      stat = fs.lstatSync(this.file);
    } catch (e) {
      if (e.code === "ENOENT") return null;
      throw e;
    }
    if (!stat.isFile() || stat.isSymbolicLink()) return { foreign: true };
    const text = fs.readFileSync(this.file, "utf8");
    return { foreign: !owned(text), disabled: disabled(text) };
  }
  enabled() {
    if (!this.available()) return false;
    if (this.platform === "linux") {
      const entry = this.entry();
      return !!entry && !entry.foreign && !entry.disabled;
    }
    const settings = this.app.getLoginItemSettings(this.settings());
    // Windows reports a Run entry the person disabled in Task Manager.
    return (
      !!settings.openAtLogin && settings.executableWillLaunchAtLogin !== false
    );
  }
  // Reading the entry can fail when the path is unreadable or not a folder.
  // Settings must still load, so report the problem instead of throwing.
  status() {
    const available = this.available();
    if (!available) return { available, enabled: false, error: "" };
    try {
      return { available, enabled: this.enabled(), error: "" };
    } catch (e) {
      return {
        available,
        enabled: false,
        error:
          "Could not read " +
          this.file +
          " (" +
          (e.code || e.message) +
          "). Fix or move that path to use start at login.",
      };
    }
  }
  set(enabled) {
    if (typeof enabled !== "boolean")
      throw Error("Choose true or false for start at login.");
    if (!this.available()) throw Error(unavailable);
    if (this.platform === "linux") {
      const entry = this.entry();
      if (enabled && entry?.foreign)
        throw Error(
          "An autostart entry Opensky did not create is in the way. Move or remove " +
            this.file +
            " to use this setting.",
        );
      if (enabled) {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        fs.writeFileSync(
          this.file,
          [
            "[Desktop Entry]",
            "Type=Application",
            "Name=Opensky",
            "Comment=Control your desktop by voice or text",
            "Exec=" +
              entryValue(
                command(this.execPath, this.defaultApp, this.argv, this.env),
              ),
            "Icon=opensky",
            "Terminal=false",
            "X-GNOME-Autostart-enabled=true",
            marker,
            "",
          ].join("\n"),
          { mode: 0o644 },
        );
      } else if (entry && !entry.foreign) fs.rmSync(this.file);
    } else {
      this.app.setLoginItemSettings({
        openAtLogin: enabled,
        ...this.settings(),
      });
    }
    if (this.enabled() !== enabled)
      throw Error(
        enabled
          ? "Opensky could not enable start at login."
          : "Opensky could not disable start at login.",
      );
  }
}
module.exports = { Login, LOGIN_FLAG };
