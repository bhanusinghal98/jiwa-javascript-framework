const test = require("node:test");
const assert = require("node:assert/strict");
const { romanize } = require("../app/hinglish");
const {
  languageCatalog,
  languageCode,
  languageInstructions,
  whisperLanguage,
  quickCommand,
} = require("../app/languages");

test("Devanagari replies are shown as Hinglish in Latin letters", () => {
  assert.equal(
    romanize("ठीक है, यूट्यूब खोल दिया।"),
    "theek hai, YouTube khol diya.",
  );
  assert.equal(
    romanize("मैं अभी सर्च पर क्लिक कर रहा हूँ"),
    "main abhi search par click kar raha hoon",
  );
  const spelled = {
    करना: "karna",
    समझना: "samajhna",
    बदलना: "badalna",
    काम: "kaam",
    आज: "aaj",
    कमरा: "kamra",
    हिंदी: "hindi",
    संपर्क: "sampark",
    स्वागत: "swagat",
    चाहिए: "chahiye",
    करें: "karein",
    भूल: "bhool",
    ज़रूर: "zaroor",
    दिखाओ: "dikhao",
  };
  for (const [hindi, latin] of Object.entries(spelled))
    assert.equal(romanize(hindi), latin, hindi);
  assert.equal(romanize("१२३ वीडियो"), "123 video");
});

test("text without Devanagari is left exactly as it was", () => {
  for (const text of ["Done", "Paused · You took control", "", "café 日本"])
    assert.equal(romanize(text), text);
  assert.equal(romanize(undefined), undefined);
});

test("Hinglish is a language choice that understands Hindi and English", () => {
  assert.equal(languageCode("hi-Latn"), "hi-Latn");
  assert.equal(whisperLanguage("hi-Latn"), "hi");
  const entry = languageCatalog().find((l) => l.id === "hi-Latn");
  assert.equal(entry.label, "Hinglish");
  assert.equal(entry.native, "Hinglish");
  const rule = languageInstructions("hi-Latn");
  assert.match(rule, /Hindi, English or Hinglish/);
  assert.match(rule, /Latin/);
  assert.match(rule, /never in Devanagari/);
  // Hindi and English quick commands both work.
  assert.deepEqual(quickCommand("नीचे स्क्रॉल करो", "hi-Latn"), {
    action: "scroll",
    dy: 600,
  });
  assert.deepEqual(quickCommand("scroll down", "hi-Latn"), {
    action: "scroll",
    dy: 600,
  });
});
