// Run with node scripts/start.js scripts/check-tasks.js. No real commands,
// personal settings, microphone capture or external requests.
const { app, ipcMain, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const assert = require("node:assert/strict");
const { Studio } = require("../app/studio");
const root = fs.mkdtempSync(path.join(os.tmpdir(), "jiwa-dashboard-test-"));
app.setPath("userData", root);
app.disableHardwareAcceleration();
app
  .whenReady()
  .then(async () => {
    const studio = new Studio("win32");
    studio.init({
      timer: false,
      directory: root,
      documents: () => root,
      request: async (url) =>
        new Response(
          JSON.stringify(
            url.hostname === "www.wikidata.org"
              ? {
                  search: [{ id: "Q10", label: "Mars", description: "Planet" }],
                }
              : {
                  query: {
                    pages: [
                      {
                        pageid: 1,
                        title: "Mars",
                        extract: "<button>Untrusted</button>",
                      },
                    ],
                  },
                },
          ),
        ),
    });
    const actions = [];
    ipcMain.handle("jiwa:action", async (e, op, data) => {
      if (op === "studio") await studio.command(data);
      else if (op !== "state") actions.push({ op, data });
      return {
        provider: "local",
        wake: "off",
        theme: "system",
        version: "0.9.0",
        studio: studio.snapshot(),
      };
    });
    const w = new BrowserWindow({
      useContentSize: true,
      width: 920,
      height: 600,
      show: false,
      webPreferences: {
        preload: path.join(__dirname, "../app/jiwa-preload.js"),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
      },
    });
    w.removeMenu();
    const run = (s) => w.webContents.executeJavaScript(s);
    await w.loadFile(path.join(__dirname, "../app/jiwa.html"));
    const check = async (s) => {
      for (let n = 0; n < 50; n++) {
        if (await run(s)) return;
        await new Promise((resolve) => setTimeout(resolve, 40));
      }
      throw Error(
        "Failed UI check " +
          s +
          " · " +
          (await run("document.getElementById('toast').textContent")),
      );
    };
    await check("document.getElementById('taskStorage').textContent.length>0");
    await run("document.querySelector('[data-tab=tasks]').click()");
    await check("!document.getElementById('tasks').hidden");
    await check(
      "document.getElementById('tasks').scrollWidth<=document.getElementById('tasks').clientWidth && document.querySelector('aside').scrollHeight<=innerHeight",
    );
    if (process.argv.includes("--capture")) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      fs.writeFileSync(
        path.resolve(__dirname, "../../jiwa-tasks-preview.png"),
        (await w.webContents.capturePage()).toPNG(),
      );
    }
    await run(
      "document.getElementById('phrase').value='Work mode'; document.getElementById('steps').value='open gmail and maps';document.getElementById('savePhrase').click()",
    );
    await check("!!document.querySelector('#savedPhrases button')");
    await run("document.querySelector('#savedPhrases button').click()");
    await run(
      "document.getElementById('jobTopic').value='Mars';document.getElementById('jobAdd').click()",
    );
    await check("!!document.querySelector('#jobList [data-job]')");
    await Promise.all([...studio.active.values()].map((job) => job.settled));
    w.webContents.send("jiwa:event", {
      kind: "sync",
      studio: studio.snapshot(),
      wake: "off",
      provider: "local",
    });
    await check(
      "document.querySelector('#jobList details')?.textContent.includes('<button>Untrusted</button>') && !document.querySelector('#jobList details button')",
    );
    await run("document.querySelector('#jobList button').click()");
    await check("!!document.querySelector('#jobList input[type=email]')");
    assert.deepEqual(actions, [{ op: "send", data: "run routine work mode" }]);
    assert.ok(
      fs.existsSync(path.join(root, studio.data.jobs[0].document.name)),
    );
    fs.unlinkSync(path.join(root, studio.data.jobs[0].document.name));
    studio.close();
    w.destroy();
    console.log("Dashboard, routine, research, report and email controls OK");
    app.exit(0);
  })
  .catch((error) => {
    console.error(error);
    app.exit(1);
  });
