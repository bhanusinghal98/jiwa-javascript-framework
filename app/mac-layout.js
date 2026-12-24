// Keep titles out of process arguments and logs. Only use a named window
// while it still has a single match in the original process.
const { execFile } = require("node:child_process");
const script = String.raw`
ObjC.import("Foundation");
function run(){
  var data=$.NSFileHandle.fileHandleWithStandardInput.readDataToEndOfFile;
  var req=JSON.parse(ObjC.unwrap($.NSString.alloc.initWithDataEncoding(data,$.NSUTF8StringEncoding)));
  var processes=Application("System Events").applicationProcesses;
  var p=processes.byName(req.name);
  if(!p.exists() && req.name==="Visual Studio Code")p=processes.byName("Code");
  if(!p.exists())return "null";
  var pid=p.unixId(), titles=p.windows.name();
  if(!titles.length)return "null";
  if(req.group)return JSON.stringify(titles.map(function(title){return {pid:pid,title:title};}));
  var title=req.bound?req.bound.title:titles[0];
  var i=titles.indexOf(title);
  if((req.bound && req.bound.pid!==pid)||i<0||titles.lastIndexOf(title)!==i)throw Error("changed");
  // Raising or restoring can change the order of the same app's windows.
  var w=title?p.windows.byName(title):p.windows[i];
  if(!w.exists()||w.name()!==title||(!title&&titles.length>1))throw Error("changed");
  if(w.attributes.byName("AXFullScreen").exists() && w.attributes.byName("AXFullScreen").value())throw Error("fullscreen");
  var mini=w.attributes.byName("AXMinimized");
  if(req.minimize){
    mini.value=true;
    delay(0.12);
    return JSON.stringify({pid:pid,title:title,minimized:mini.value()});
  }
  if(req.box){
    if(mini.value()){ mini.value=false; delay(0.15); }
    var b=req.box;
    w.position=[b.x,b.y];
    w.size=[b.width,b.height];
    w.position=[b.x,b.y];
    if(b.minimized)mini.value=true;
    else w.actions.byName("AXRaise").perform();
    delay(0.08);
  }
  var pos=w.position(),size=w.size();
  return JSON.stringify({pid:pid,title:title,rect:{x:pos[0],y:pos[1],width:size[0],height:size[1],minimized:mini.value()}});
}
`;
function runScript(request) {
  return new Promise((resolve, reject) => {
    const fail = () =>
      reject(
        Error(
          "Select a single app window, exit full screen and check Accessibility access.",
        ),
      );
    const child = execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script],
      { timeout: 4500 },
      (error, out) => {
        if (error) return fail();
        try {
          resolve(JSON.parse(out));
        } catch {
          fail();
        }
      },
    );
    child.stdin.on("error", fail);
    child.stdin.end(JSON.stringify(request));
  });
}
async function macLayout(name, run = runScript, group = false) {
  const found = await run({ name, group });
  if (group) return (found || []).map((item) => macEntry(name, run, item));
  if (!found) return null;
  return macEntry(name, run, found);
}
function macEntry(name, run, found) {
  const bound = { pid: found.pid, title: found.title };
  async function access(box) {
    const result = await run({ name, bound, box });
    if (!result || result.pid !== bound.pid || result.title !== bound.title)
      throw Error("The selected Mac window changed.");
    return result.rect;
  }
  return {
    id: JSON.stringify(bound),
    async minimize() {
      const result = await run({ name, bound, minimize: true });
      return (
        !!result?.minimized &&
        result.pid === bound.pid &&
        result.title === bound.title
      );
    },
    save: () => access(),
    measure: () => access(),
    move: (box) => access(box),
    async restore(box) {
      const rect = await access(box);
      if (
        rect.minimized !== box.minimized ||
        !require("./window-control").atPlacement(rect, box)
      )
        throw Error("Could not verify the restored window.");
    },
  };
}
async function minimizeMacWindows(desktop, check) {
  const list = (await desktop.fresh()).filter((win) => !win.minimized);
  if (!list.length) return "No visible app windows to minimize.";
  let done = 0;
  for (const name of new Set(list.map((win) => win.name))) {
    await check();
    const entries = await macLayout(name, runScript, true).catch(() => []);
    for (const win of list.filter((item) => item.name === name)) {
      await check();
      const matches = entries.filter(
        (entry) => JSON.parse(entry.id).title === win.title,
      );
      if (
        matches.length === 1 &&
        (await matches[0].minimize().catch(() => false))
      )
        done++;
    }
  }
  if (done !== list.length)
    throw Error(
      "Minimized " +
        done +
        " of " +
        list.length +
        " windows. Check the remaining windows.",
    );
  return "Minimized " + done + (done === 1 ? " window" : " windows");
}
module.exports = { macLayout, minimizeMacWindows };
