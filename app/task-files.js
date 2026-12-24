const fs = require("node:fs/promises");
const path = require("node:path");
const { randomUUID } = require("node:crypto");
const { setTimeout: wait } = require("node:timers/promises");
const folders = ["pictures", "desktop", "downloads", "documents"];
const fileActions = [
  "save_screenshot",
  "select_file",
  "attach_file",
  "gmail_compose",
];
function validateFile(s) {
  if (s.action === "gmail_compose") {
    if (
      typeof s.text !== "string" ||
      s.text.length > 254 ||
      !/^[a-z0-9][a-z0-9._%+-]*@[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,63}$/i.test(
        s.text,
      )
    )
      throw Error("Specify one complete email address.");
  } else if (s.action === "save_screenshot") {
    if (s.text != null && s.text !== "choose" && !folders.includes(s.text))
      throw Error("Use choose, pictures, documents, downloads or desktop.");
  } else if (s.action === "select_file") {
    if (
      s.text != null &&
      (typeof s.text !== "string" ||
        s.text.length > 200 ||
        /^[. ]|[\\/:*?"<>|\p{Cc}\p{Cf}]|[. ]$/u.test(s.text))
    )
      throw Error("Choose a file by name, not a path.");
  } else if (s.action === "attach_file" && s.text)
    throw Error("Choose the file before attaching.");
}
function gmailURL(to) {
  validateFile({ action: "gmail_compose", text: to });
  const url = new URL("https://mail.google.com/mail/");
  url.search = new URLSearchParams({ view: "cm", fs: "1", to }).toString();
  return url.href;
}
async function identity(file) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.isSymbolicLink())
    throw Error("Select a regular file.");
  return [stat.dev, stat.ino, stat.size, stat.mtimeMs, stat.ctimeMs].join(":");
}
class TaskFiles {
  constructor(folder) {
    this.folder = folder;
  }
  async remember(file, signal) {
    const stamp = await identity(file);
    signal.throwIfAborted();
    this.current = { file, stamp };
    return path.basename(file);
  }
  async save(data, folder, signal, directory) {
    this.current = null;
    validateFile({ action: "save_screenshot", text: folder });
    const prefix = "data:image/png;base64,";
    if (!data?.startsWith(prefix)) throw Error("Screenshot failed.");
    const bytes = Buffer.from(data.slice(prefix.length), "base64");
    if (bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a")
      throw Error("Invalid screenshot.");
    if (folder === "choose" && !directory)
      throw Error("Choose a folder first.");
    const dir =
      folder === "choose"
        ? directory
        : folder
          ? this.folder(folder)
          : path.join(this.folder("pictures"), "Jiwa");
    signal.throwIfAborted();
    await fs.mkdir(dir, { recursive: true });
    const name =
      "Jiwa-" +
      new Date().toISOString().replace(/[:.]/g, "-") +
      "-" +
      randomUUID().slice(0, 6) +
      ".png";
    const file = path.join(dir, name);
    signal.throwIfAborted();
    await fs.writeFile(file, bytes, { mode: 0o600, flag: "wx", signal });
    return this.remember(file, signal);
  }
  async select(name, pick, signal) {
    this.current = null;
    validateFile({ action: "select_file", text: name });
    const found = [];
    if (name)
      for (const folder of folders) {
        const file = path.join(this.folder(folder), name);
        try {
          await identity(file);
          found.push(file);
        } catch {}
      }
    signal.throwIfAborted();
    const file = found.length === 1 ? found[0] : await pick();
    if (!file) throw Error("File selection cancelled.");
    return this.remember(file, signal);
  }
  async verified(expected) {
    if (
      !expected ||
      (await identity(expected.file).catch(() => null)) !== expected.stamp ||
      expected !== this.current
    )
      throw Error("File missing or changed. Select it again.");
    return expected.file;
  }
}
// Address only the native Open dialog, never a web input or a Save As dialog.
function windowsChooser() {
  const user = require("koffi").load("user32.dll");
  const active = user.func("void *GetForegroundWindow()");
  const visible = user.func("int IsWindowVisible(void *)");
  const ancestor = user.func("void *GetAncestor(void *, uint32_t)");
  const cls = user.func("int GetClassNameW(void *, void *, int)");
  const child = user.func("void *GetDlgItem(void *, int)");
  const find = user.func("void *FindWindowExW(void *, void *, str16, void *)");
  const read = user.func(
    "intptr_t SendMessageTimeoutW(void *, uint32_t, uintptr_t, void *, uint32_t, uint32_t, _Out_ uintptr_t *)",
  );
  const post = user.func(
    "int PostMessageW(void *, uint32_t, uintptr_t, void *)",
  );
  const app = require("./controls/front").windows();
  const klass = (h) => {
    const b = Buffer.alloc(512);
    return h ? b.toString("utf16le", 0, 2 * cls(h, b, 256)) : "";
  };
  function text(h) {
    const buf = Buffer.alloc(65536),
      count = [0];
    if (!read(h, 13, 32768, buf, 2, 800, count)) return "";
    return buf.toString("utf16le", 0, Number(count[0]) * 2);
  }
  const h = active();
  const browser = app(h)?.id;
  const owner = h && ancestor(h, 3);
  if (
    !/^(chrome|msedge|firefox|brave|opera|vivaldi)\.exe$/i.test(browser) ||
    klass(h) !== "#32770" ||
    !owner ||
    app(owner)?.id !== browser
  )
    throw Error("Click Attach or Upload and wait for the browser Open dialog.");
  const open = child(h, 1);
  const combo = child(h, 1148);
  const box =
    klass(combo) === "ComboBoxEx32"
      ? find(combo, null, "ComboBox", null)
      : combo;
  const edit = (box && find(box, null, "Edit", null)) || child(h, 1152);
  if (
    !open ||
    klass(edit) !== "Edit" ||
    !/^(open|choose|select|खोलें)$/i.test(text(open).replaceAll("&", "").trim())
  )
    throw Error(
      "Could not verify the browser file picker. Select the file manually.",
    );
  return async (file, signal) => {
    const check = () => {
      signal.throwIfAborted();
      if (
        active() !== h ||
        app(h)?.id !== browser ||
        child(h, 1) !== open ||
        ancestor(h, 3) !== owner ||
        ancestor(edit, 2) !== h
      )
        throw Error("File picker changed.");
    };
    check();
    const ok = [0];
    if (
      !read(edit, 12, 0, Buffer.from(file + "\0", "utf16le"), 2, 1000, ok) ||
      !Number(ok[0]) ||
      text(edit) !== file
    )
      throw Error("Could not verify the selected file.");
    check();
    if (!post(open, 245, 0, null))
      throw Error("Could not confirm file selection.");
    for (let i = 0; i < 20 && visible(h); i++) {
      await wait(100);
      signal.throwIfAborted();
    }
    if (visible(h)) throw Error("Check the file picker before continuing.");
    await wait(300);
  };
}
module.exports = {
  fileActions,
  validateFile,
  gmailURL,
  TaskFiles,
  windowsChooser,
};
