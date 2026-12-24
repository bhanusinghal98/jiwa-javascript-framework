const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  local,
  LocalCommands,
  normalizeShortcut,
  validate,
} = require("../app/commands");
const { chord } = require("../app/linux");
const LocalVision = require("../app/local-vision");
const { Vercel } = require("../app/vercel");
const { endpoint } = require("../app/local-services");

test("allow only named folders and apps, including polite spoken requests", () => {
  for (const [input, name] of [
    ["Hey Opensky, can you open Chrome?", "chrome"],
    ["Hey, Open Sky, can you open Chrome?", "chrome"],
    ["Opensky, please open my Downloads folder.", "downloads"],
    ["Open the desktop", "desktop"],
    ["Open my documents", "documents"],
    ["Could you open pictures, please?", "pictures"],
    ["Please can you open Chrome?", "chrome"],
    [
      "Hey Opensky, please could you please open my Downloads folder",
      "downloads",
    ],
    ["open videos", "videos"],
    ["Open Safari", "browser"],
    ["open Google Chrome", "chrome"],
    ["Open up Finder.", "files"],
    ["open the calculator app", "calculator"],
    ["Can you open System Settings?", "settings"],
    ["open up my downloads", "downloads"],
  ]) {
    const step = local(input);
    assert.deepEqual(step, { action: "open", text: name });
    validate([step]);
  }
  for (const input of [
    "open ../Documents",
    "open the chrome folder",
    "open https://example.com",
    "don't open Chrome",
    "open constructor",
    "open the downloads app",
    "open the safari folder",
    "open app",
    "open up",
    "open google chrome and safari",
    "click and scroll down",
    "press enter then click",
    "Please don't press primary+.",
    "Please can you not open Chrome",
    "Please press primary+. then click",
    "Could you press primary+",
    "scroll more",
    "scroll up if needed",
    "open downloads and erase them",
    "double click the second one",
    "open my work folder",
    "Hey, Open Sky, don't open Chrome",
    "scroll down, then go back up",
    "go to the next tab and close it",
    "switch to the previous tab if it is open",
  ])
    assert.equal(local(input), undefined, input);
  assert.throws(
    () => validate([{ action: "open", text: "/tmp" }]),
    /Unsupported app/,
  );
});

test("exact Chinese Chrome requests use the same local app as open Chrome", () => {
  for (const language of ["auto", "zh", "zh-Hans", "zh-Hant"]) {
    for (const input of [
      "打开chrome",
      "  打開 Chrome。 ",
      "开启 Google Chrome!",
      "開啟Google Chrome！",
    ]) {
      const step = local(input, language);
      assert.deepEqual(step, { action: "open", text: "chrome" }, input);
      validate([step]);
    }
    for (const input of [
      "不要打开Chrome",
      "打開 Chrome？",
      "打开 Chrome 设置",
      "開啟 Chrome 然後搜尋",
      "打开Chrome.exe",
      "打开Chrome https://example.com",
      "打开企业微信",
    ])
      assert.equal(local(input, language), undefined, input);
    assert.deepEqual(local("打开浏览器", language), {
      action: "open",
      text: "browser",
    });
  }
  assert.equal(local("打开chrome", "en"), undefined);
  assert.equal(local("開啟 Chrome", "ja"), undefined);
});

test("Chinese arrow commands send one key only for an exact request", () => {
  for (const language of ["auto", "zh", "zh-Hans", "zh-Hant"]) {
    for (const [direction, text] of [
      ["左", "left"],
      ["右", "right"],
      ["上", "up"],
      ["下", "down"],
    ]) {
      for (const input of [`按向${direction}键。`, `按下向${direction}鍵！ `]) {
        const step = local(input, language);
        assert.deepEqual(step, { action: "press", text }, input);
        validate([step]);
      }
    }
    for (const input of [
      "向左",
      "按左键",
      "不要按向上键",
      "按向右鍵兩次",
      "按向下键然后回车",
      "按 Shift 和向左键",
      "按向上键？",
    ])
      assert.equal(local(input, language), undefined, input);
  }
  assert.equal(local("按向左键", "ja"), undefined);
  assert.equal(local("按向右鍵", "yue"), undefined);
});

test("model shortcuts are checked before any step in the batch runs", () => {
  for (const text of ["f5", "shift", "alt+", "a+b", "ctrl+--help", "__proto__"])
    assert.throws(
      () =>
        validate([
          { action: "click", x: 10, y: 10 },
          { action: "type", text: "hello" },
          { action: "press", text },
        ]),
      /Unsupported shortcut/,
      text,
    );
  for (const text of ["primary+[", "Ctrl + Shift + T", "meta+]", "escape"]) {
    validate([{ action: "press", text }]);
    chord(text);
  }
});
test("normalizeShortcut maps common aliases onto keys every driver supports", () => {
  for (const [value, expected] of [
    ["control+return", "ctrl+enter"],
    ["Ctrl + Option + Del", "ctrl+alt+delete"],
    ["cmd+shift+p", "primary+shift+p"],
    ["win+r", "meta+r"],
    ["super+e", "meta+e"],
    ["opt+bs", "alt+backspace"],
    ["esc", "escape"],
    ["cr", "enter"],
    ["spacebar", "space"],
    ["Space Bar", "space"],
    ["option+arrowleft", "alt+left"],
    ["arrow_right", "right"],
    ["page_up", "pageup"],
    ["shift+pgdn", "shift+pagedown"],
    ["alt+prior", "alt+pageup"],
    ["next", "pagedown"],
    ["equal", "="],
    ["minus", "-"],
    ["dash", "-"],
    ["comma", ","],
    ["dot", "."],
    ["forwardslash", "/"],
    ["bracketleft", "["],
    ["rightbracket", "]"],
    ["Ctrl+Alt+T", "ctrl+alt+t"],
  ]) {
    assert.equal(normalizeShortcut(value), expected, value);
    assert.equal(normalizeShortcut(expected), expected, value);
  }
});
test("normalizeShortcut keeps every component, leaving empty ones invalid", () => {
  for (const [value, normalized] of [
    ["+delete", "+delete"],
    ["ctrl++a", "ctrl++a"],
    ["ctrl+enter+", "ctrl+enter+"],
    ["ctrl++", "ctrl++"],
    ["primary + +", "primary++"],
    ["ctrl+shift++", "ctrl+shift++"],
    ["+", "+"],
    ["alt+", "alt+"],
    ["a+b", "a+b"],
  ])
    assert.equal(normalizeShortcut(value), normalized, value);
  for (const text of ["f5", "shift", "ctrl+--help", "__proto__", "plus"])
    assert.throws(
      () => validate([{ action: "press", text }]),
      /Unsupported shortcut/,
      text,
    );
});
test("validate accepts alias spellings and stores the canonical chord", () => {
  for (const [text, canonical] of [
    ["control+esc", "ctrl+escape"],
    ["cmd+comma", "primary+,"],
    ["option+page_down", "alt+pagedown"],
  ]) {
    const [step] = validate([{ action: "press", text }]);
    assert.equal(step.text, canonical, text);
    chord(canonical);
  }
});
test("press commands accept key aliases and stay strict about non-chords", () => {
  for (const [input, text] of [
    ["press control+enter", "ctrl+enter"],
    ["press Option + Arrow Right", "alt+right"],
    ["Hey Opensky, press cmd+tab.", "primary+tab"],
    ["press del", "delete"],
  ]) {
    const step = local(input);
    assert.deepEqual(step, { action: "press", text }, input);
    validate([step]);
    chord(step.text);
  }
  for (const input of ["press enter then click", "press shift", "press f5"])
    assert.equal(local(input), undefined, input);
});
test("malformed plus spellings are rejected by local, validate and batches", () => {
  for (const text of ["+delete", "ctrl++a", "ctrl+enter+", "plus", "+"]) {
    assert.equal(local("press " + text), undefined, text);
    assert.throws(
      () => validate([{ action: "press", text }]),
      /Unsupported shortcut/,
      text,
    );
    assert.throws(
      () =>
        validate([
          { action: "click", x: 10, y: 10 },
          { action: "type", text: "hello" },
          { action: "press", text },
        ]),
      /Unsupported shortcut/,
      text,
    );
  }
});
test("press candidates are normalized and validated in order", () => {
  for (const [input, text] of [
    ["press enter.", "enter"],
    ["press enter please", "enter"],
    ["Please press primary+.", "primary+."],
  ]) {
    const step = local(input);
    assert.deepEqual(step, { action: "press", text }, input);
    validate([step]);
    chord(step.text);
  }
  for (const input of ["don't press enter", "press enter and click"])
    assert.equal(local(input), undefined, input);
});
test("navigation, selection and formatting send chords supported by each platform", () => {
  for (const [input, other, mac = other] of [
    ["open a new tab", "primary+t"],
    ["switch to tab 3", "primary+3"],
    ["next tab", "ctrl+tab"],
    ["go to the next tab", "ctrl+tab"],
    ["switch to the previous tab", "ctrl+shift+tab"],
    ["go to last tab", "primary+9"],
    ["previous tab", "ctrl+shift+tab"],
    ["reopen closed tab", "primary+shift+t"],
    ["select the address bar", "primary+l"],
    ["find on page", "primary+f"],
    ["go back", "alt+left", "primary+["],
    ["go forward", "alt+right", "primary+]"],
    ["switch apps", "alt+tab", "primary+tab"],
    ["zoom in", "primary+="],
    ["zoom out", "primary+-"],
    ["reset zoom", "primary+0"],
    ["page down", "pagedown"],
    ["scroll to the top", "ctrl+home", "primary+up"],
    ["select previous word", "ctrl+shift+left", "alt+shift+left"],
    ["select to the end of the line", "shift+end", "primary+shift+right"],
    ["underline the selection", "primary+u"],
    ["bold selected text", "primary+b"],
    ["press the right arrow key", "right"],
    ["press primary+.", "primary+."],
    ["Please press primary+.", "primary+."],
    ["Hey Opensky, could you press ctrl+.", "ctrl+."],
    ["press  .", "."],
    ["Please press enter.", "enter"],
  ]) {
    for (const platform of ["linux", "win32", "darwin"]) {
      const step = local(input, "en", platform);
      assert.deepEqual(
        step,
        { action: "press", text: platform === "darwin" ? mac : other },
        input,
      );
      chord(step.text);
      validate([step]);
    }
  }
  assert.equal(local("tab 10"), undefined);
});
test("pointer actions use the current location and literals preserve punctuation", () => {
  assert.deepEqual(local("Double click."), { action: "double_click" });
  assert.deepEqual(local("Right-click"), { action: "right_click" });
  assert.deepEqual(local("Take a screenshot."), {
    action: "copy_region",
    x: 0,
    y: 0,
    w: 1000,
    h: 1000,
  });
  assert.equal(local("type Hello,   please?").text, "Hello,   please?");
  assert.equal(local("label Already\nDone!").text, "Already\nDone!");
  assert.throws(() => validate([local("scroll down 3001")]), /Invalid scroll/);
});
test("type preserves spaces after the first separator, including at the end", () => {
  assert.deepEqual(local("type Hello, "), { action: "type", text: "Hello, " });
  assert.equal(local("  TYPE   Hello!  ").text, "  Hello!  ");
  assert.equal(local("type   "), undefined);
  assert.equal(local("label Hello!  ").text, "Hello!");
});
test("exact shortcuts accept whitespace after sentence-final punctuation", () => {
  const commands = new LocalCommands();
  for (const [input, language, expected] of [
    [" 向下滚动。   ", "zh-Hans", { action: "scroll", dy: 600 }],
    ["向下捲動。\u3000", "zh-Hant", { action: "scroll", dy: 600 }],
    ["Desplázate hacia abajo.\t", "es", { action: "scroll", dy: 600 }],
    ["Open calculator.   ", "en", { action: "open", text: "calculator" }],
  ])
    assert.deepEqual(commands.match(input, language), expected, language);
  for (const [input, language] of [
    ["不要向下滚动。   ", "zh-Hans"],
    ["向下捲動。接著停住。\u3000", "zh-Hant"],
    ["No te desplaces; desplázate hacia abajo. ", "es"],
    ["Desplázate hacia abajo. ", "zh-Hans"],
    ["Don't open calculator. ", "en"],
  ])
    assert.equal(commands.match(input, language), undefined, input);
});
test("a little more follows only a recent, completed local scroll", () => {
  let now = 10;
  const commands = new LocalCommands(() => now);
  const down = commands.match("Scroll down a bit.");
  assert.deepEqual(down, { action: "scroll", dy: 200 });
  assert.deepEqual(local("scroll down a little bit more"), down);
  assert.equal(commands.match("A little more."), undefined);
  commands.completed(down);
  now += 14999;
  assert.deepEqual(commands.match("A little more."), down);
  assert.equal(commands.match("A little more."), undefined);
  const up = commands.match("scroll up 400");
  commands.completed(up);
  assert.deepEqual(commands.match("Scroll a little more."), {
    action: "scroll",
    dy: -200,
  });
  for (const interrupt of [
    () => {
      now += 15000;
    },
    () => commands.match("which page is this?"),
    () => commands.match("click"),
    () => commands.reset(),
  ]) {
    commands.completed(up);
    interrupt();
    assert.equal(commands.match("A bit more."), undefined);
  }
});

test("Chinese scroll follow-ups need a recent local direction and an exact phrase", () => {
  let now = 0;
  const commands = new LocalCommands(() => now);
  for (const language of ["auto", "zh", "zh-Hans", "zh-Hant"]) {
    for (const text of ["再滚动一点。", "再滾動一點", "再捲動一點！ "]) {
      const step = commands.match("向上滚动", language);
      assert.equal(commands.match(text, language), undefined);
      commands.completed(step);
      assert.deepEqual(commands.match(text, language), {
        action: "scroll",
        dy: -200,
      });
      assert.equal(commands.match(text, language), undefined);
    }
  }
  const down = local("向下滚动");
  commands.completed(down);
  now += 14999;
  assert.deepEqual(commands.match("再滚动一点"), { action: "scroll", dy: 200 });
  commands.completed(down);
  commands.reset();
  assert.equal(commands.match("再捲動一點"), undefined);
  commands.completed(down);
  commands.match("click");
  assert.equal(commands.match("再滚动一点"), undefined);
  for (const [text, language] of [
    ["再滚动一点", "ja"],
    ["再捲動一點", "yue"],
    ["不要再滚动一点", "zh"],
    ["再滚动一点然后点击", "zh-Hans"],
    ["再一點", "zh-Hant"],
  ]) {
    commands.completed(down);
    assert.equal(commands.match(text, language), undefined);
    assert.equal(commands.match("再滚动一点"), undefined);
  }
  commands.completed(down);
  now += 15000;
  assert.equal(commands.match("再滾動一點"), undefined);
});

for (const Client of [LocalVision, Vercel])
  test(
    Client.name +
      " routes Whisper shortcuts without requesting a screen or a model",
    async () => {
      const lines = [
        "Scroll down.",
        "A little more.",
        "Next tab.",
        "向下捲動。",
        "再滚动一点。",
        "按向左键。",
        "按下向右鍵！",
      ];
      const steps = [];
      const client = new Client(
        null,
        {
          arm() {},
          status() {},
          done() {},
          cancel() {},
          error: assert.fail,
          frame: assert.fail,
          act: async ([step], localOnly) => {
            assert.equal(localOnly, true);
            steps.push(step);
          },
        },
        async (url) => {
          assert.equal(url, endpoint("whisper") + "/inference");
          return Response.json({ text: lines.shift() });
        },
      );
      const turns = lines.length;
      for (let turn = 0; turn < turns; turn++)
        await client.ask(null, "data:audio/wav;base64,YXVkaW8=");
      assert.deepEqual(steps, [
        { action: "scroll", dy: 600 },
        { action: "scroll", dy: 200 },
        { action: "press", text: "ctrl+tab" },
        { action: "scroll", dy: 600 },
        { action: "scroll", dy: 200 },
        { action: "press", text: "left" },
        { action: "press", text: "right" },
      ]);
    },
  );

test("open accepts listed programs in any case and common aliases", () => {
  for (const [text, name] of [
    ["Chrome", "chrome"],
    [" Google Chrome.app ", "chrome"],
    ["Safari", "browser"],
    ["Web Browser", "browser"],
    ["Finder", "files"],
    ["System Settings", "settings"],
    ["Downloads", "downloads"],
  ]) {
    const [step] = validate([{ action: "open", text }]);
    assert.equal(step.text, name, text);
  }
});

test("open still rejects web addresses and anything unlisted", () => {
  for (const text of [
    "YouTube",
    "youtube.com",
    "https://www.youtube.com/",
    "chrome.exe",
    "/tmp",
    "__proto__",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "ms-settings:",
    "Constructor",
  ])
    assert.throws(
      () => validate([{ action: "open", text }]),
      /Unsupported app/,
      text,
    );
});
