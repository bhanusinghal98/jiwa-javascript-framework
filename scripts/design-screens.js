// Photographs every screen in design/prototype.html.
//   npm run design:screens                 all screens
//   npm run design:screens -- bar ask-     only names that start with these
//   npm run design:screens -- --boards DIR also makes contact sheets in DIR
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { file, read, screens } = require("./design");

const args = process.argv.slice(2);
const flag = args.indexOf("--boards");
const boards = flag >= 0 ? path.resolve(args.splice(flag, 2)[1]) : "";
const wanted = args.filter((arg) => !arg.startsWith("-"));
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-design-"));

app.setPath("userData", profile);
app.commandLine.appendSwitch("force-device-scale-factor", "2");
app.commandLine.appendSwitch("force-color-profile", "srgb");
app.on("window-all-closed", () => {});

async function photograph() {
  const window = new BrowserWindow({
    width: 840,
    height: 900,
    useContentSize: true,
    show: false,
    webPreferences: { offscreen: true, sandbox: true },
  });
  const errors = [];
  let current = "start";
  window.webContents.on("console-message", (event) => {
    if (event.level === "error") errors.push(`${current}: ${event.message}`);
  });
  const run = (code) => window.webContents.executeJavaScript(code, true);
  await window.loadFile(file("prototype.html"));
  await run("document.documentElement.classList.add('shots')");
  const groups = screens(read("prototype.html"));
  fs.mkdirSync(file("screens"), { recursive: true });
  const all = groups.flatMap((group) => group.items);
  for (const screen of all) {
    if (wanted.length && !wanted.some((start) => screen.id.startsWith(start)))
      continue;
    current = screen.id;
    try {
      await run(`setOS("mac");openScreen(${JSON.stringify(screen.id)})`);
    } catch (error) {
      errors.push(`${screen.id}: ${error.message}`);
      continue;
    }
    // The sky eases to its new height, so give it time to arrive.
    await wait(1700);
    const box = await run(
      "(()=>{const r=document.querySelector('#stage').getBoundingClientRect();return{x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height)}})()",
    );
    const wide = await run(
      "[...document.querySelectorAll('#stage .sheet,#stage .card,#view h1,#view .sub,#stage .menu')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>e.className||e.tagName).join()",
    );
    if (wide) errors.push(`${screen.id}: content is cut off in ${wide}`);
    const image = await window.webContents.capturePage(box);
    fs.writeFileSync(
      file("screens", `${screen.id}.jpg`),
      image.resize({ width: 1000, quality: "best" }).toJPEG(80),
    );
  }
  window.destroy();
  if (!wanted.length) {
    const keep = new Set(all.map((screen) => `${screen.id}.jpg`));
    for (const name of fs.readdirSync(file("screens")))
      if (!keep.has(name)) fs.rmSync(file("screens", name));
  }
  return { groups, errors };
}

async function sheets(groups) {
  fs.mkdirSync(boards, { recursive: true });
  for (const [index, { group, items }] of groups.entries()) {
    const columns = 3;
    const width = (1800 - 80 - (columns - 1) * 28) / columns;
    const rows = Math.ceil(items.length / columns);
    const window = new BrowserWindow({
      width: 1800,
      height: Math.ceil(130 + rows * (width * 0.9 + 64)),
      useContentSize: true,
      enableLargerThanScreen: true,
      show: false,
      webPreferences: { offscreen: true },
    });
    const page = path.join(profile, "board.html");
    fs.writeFileSync(
      page,
      `<meta charset="utf-8"><style>body{margin:0;background:#0c111b;color:#eef4ff;font:500 21px system-ui;padding:36px 40px}h1{font-size:36px;margin:0 0 28px;line-height:1.2}main{display:grid;grid-template-columns:repeat(${columns},1fr);gap:0 28px}figure{margin:0;height:${width * 0.9 + 64}px}img{width:100%;border-radius:12px;display:block}figcaption{padding-top:11px;color:#c3d1e8}</style><h1>${group}</h1><main>${items.map((item) => `<figure><img src="file://${file("screens", `${item.id}.jpg`)}"><figcaption>${item.title}</figcaption></figure>`).join("")}</main>`,
    );
    await window.loadFile(page);
    await wait(900);
    const image = await window.webContents.capturePage();
    const name = group.toLowerCase().replace(/[^a-z]+/g, "-");
    fs.writeFileSync(
      path.join(boards, `${String(index + 1).padStart(2, "0")}-${name}.jpg`),
      image.resize({ width: 1800, quality: "best" }).toJPEG(86),
    );
    window.destroy();
  }
}

app.whenReady().then(async () => {
  let code = 0;
  try {
    const { groups, errors } = await photograph();
    if (boards) await sheets(groups);
    const total = groups.flatMap((group) => group.items).length;
    console.log(`${total} screens, ${errors.length} problems`);
    for (const error of errors) console.error(error);
    code = errors.length ? 1 : 0;
  } catch (error) {
    console.error(error);
    code = 1;
  }
  fs.rmSync(profile, { recursive: true, force: true });
  app.exit(code);
});
