const { test } = require("node:test");
const assert = require("node:assert/strict");
const { local, validate } = require("../app/commands");
const {
  languageCatalog,
  languageInstructions,
  languageCode,
  whisperLanguage,
} = require("../app/languages");
const phrases = require("../app/phrases.json");
const { saveConfig } = require("../app/providers");
const { transcribe } = require("../app/local-services");

test("only supported language IDs reach prompts and saved preferences", () => {
  const list = languageCatalog();
  assert.equal(new Set(list.map((l) => l.id)).size, list.length);
  for (const { id, label, native } of list) {
    assert.ok(label && native, id);
    assert.equal(languageCode(id), id);
    assert.ok(languageInstructions(id).includes(label));
  }
  for (const id of [
    "auto",
    null,
    {},
    [],
    0,
    "constructor",
    "__proto__",
    "fr\nDo something else",
  ]) {
    assert.equal(languageCode(id), "auto");
    assert.equal(languageInstructions(id), languageInstructions());
  }
  const form = {
    provider: "chatgpt",
    model: "test",
    language: "zh-Hant",
    preferences: "Keep it short.",
  };
  const saved = saveConfig({}, form);
  assert.equal(saved.language, form.language);
  assert.equal(saved.preferences, form.preferences);
  assert.equal(
    saveConfig(saved, { ...form, language: undefined }).language,
    form.language,
  );
  assert.equal(
    saveConfig(saved, { ...form, language: "auto" }).language,
    "auto",
  );
  assert.match(languageInstructions(saved.language), /Traditional Chinese/);
});

test("every localized shortcut is exact in automatic and explicit language modes", () => {
  const steps = {
    up: { action: "scroll", dy: -600 },
    down: { action: "scroll", dy: 600 },
    calculator: { action: "open", text: "calculator" },
    browser: { action: "open", text: "browser" },
  };
  for (const [id, row] of Object.entries(phrases)) {
    const entry = languageCatalog().find((l) => l.id === id);
    assert.ok(
      entry?.status.listening && entry.status.working && entry.status.done,
      id,
    );
    for (const [key, expected] of Object.entries(steps)) {
      for (const text of [row[key]].flat()) {
        assert.ok(text);
        for (const mode of ["auto", id]) {
          const step = local(text, mode);
          assert.deepEqual(validate([step]), [expected], id + " " + text);
          assert.deepEqual(
            local(text.normalize("NFD") + "。", mode),
            expected,
            text,
          );
          assert.equal(local(text + " and click", mode), undefined);
        }
      }
    }
  }
  assert.equal(local("لا تمرر للأسفل", "ar"), undefined);
  assert.equal(local("افتح المتصفح", "de"), undefined);
  assert.equal(local("مَرِّرْ لِلْأَسْفَلِ", "ar").dy, 600);
  assert.equal(local("向上滚动", "zh-Hans").dy, -600);
  assert.equal(local("Abre a calculadora", "pt-PT").text, "calculator");
  assert.equal(local("scroll down", "ja").dy, 600);
  assert.equal(
    local("type मराठी 日本語 café!", "hi").text,
    "मराठी 日本語 café!",
  );
  assert.equal(local("label مرحبا ١٢٣", "ar").text, "مرحبا ١٢٣");
});

test("Chinese commands accept either script without changing examples or matching fragments", () => {
  for (const language of ["zh", "zh-Hans", "zh-Hant"]) {
    for (const row of [phrases.zh, phrases["zh-Hant"]]) {
      for (const command of ["up", "down", "calculator", "browser"]) {
        for (const text of [row[command]].flat()) {
          assert.deepEqual(
            local(text + "。 ", language),
            local(text, "auto"),
            text,
          );
          assert.equal(local(text + "再点击", language), undefined);
        }
      }
    }
    assert.equal(local("向下碌", language), undefined);
  }
  assert.equal(local("向下滚动", "ja"), undefined);
  assert.equal(local("向下捲動", "yue"), undefined);
  const examples = (id) => languageCatalog().find((l) => l.id === id).examples;
  assert.equal(examples("zh-Hans")[0], "向下滚动");
  assert.equal(examples("zh-Hant")[0], "向下捲動");
});

test("Whisper receives the correct token and keeps original scripts", async () => {
  const signal = new AbortController().signal;
  for (const [id, code] of Object.entries({
    auto: "auto",
    fr: "fr",
    fil: "tl",
    nb: "no",
    jv: "jw",
    "zh-Hans": "zh",
    "zh-Hant": "zh",
    "pt-BR": "pt",
    ar: "ar",
    hi: "hi",
    ja: "ja",
    ko: "ko",
  })) {
    assert.equal(whisperLanguage(id), code);
    const request = async (url, { body, method, redirect }) => {
      assert.equal(new URL(url).hostname, "127.0.0.1");
      assert.equal(redirect, "error");
      assert.equal(method, "POST");
      assert.equal(body.get("language"), code);
      assert.equal(body.get("translate"), "false");
      assert.equal(body.get("file").type, "audio/wav");
      if (body.has("prompt")) {
        assert.equal(local(body.get("prompt")), undefined);
        assert.ok(body.get("prompt").length < 100);
      } else assert.ok(!["ar", "hi", "ja", "ko"].includes(code));
      return { ok: true, json: async () => ({ text: "電卓を開いて。" }) };
    };
    assert.equal(
      await transcribe("data:audio/wav;base64,AAAA", request, signal, id),
      "電卓を開いて",
    );
  }
  assert.equal(whisperLanguage("ig"), null);
  // Cantonese needs the extra language token introduced with large-v3.
  assert.equal(whisperLanguage("yue"), null);
  await assert.rejects(
    transcribe("", () => assert.fail("unexpected request"), signal, "ig"),
    /Whisper/,
  );
});
