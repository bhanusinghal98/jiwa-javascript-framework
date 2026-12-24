const { test } = require("node:test");
const assert = require("node:assert/strict");
const { search, translateCommand } = require("../app/jiwa-commands");
const { local } = require("../app/commands");
test("Google Chrome commands avoid web search", () => {
  for (const command of ["Google Chrome band kar de", "Google Chrome kholo"])
    assert.equal(search(command, "google"), undefined);
  assert.equal(translateCommand("Google Chrome kholo"), "open chrome");
  assert.equal(
    search("Google par chrome downloads"),
    "https://www.google.com/search?q=chrome%20downloads",
  );
});
test("YouTube launch, follow-up search and Calculator", () => {
  for (const phrase of ["open YouTube", "YouTube kholo", "YouTube khol do"])
    assert.equal(search(phrase), "https://www.youtube.com/");
  for (const phrase of [
    "search for jazz",
    "usmein jazz search kar do",
    "YouTube pe jazz search karo",
    "search jazz on youtube",
  ])
    assert.equal(
      search(phrase, "youtube"),
      "https://www.youtube.com/results?search_query=jazz",
    );
  assert.equal(search("search for jazz"), undefined);
  assert.equal(search("youtube search karo"), "query");
  assert.equal(local("calculator khol do").text, "calculator");
});
test("Hinglish and Hindi shortcuts", () => {
  for (const [phrase, action, text] of [
    ["Notepad kholo", "open", "notepad"],
    ["Chrome kholo", "open", "chrome"],
    ["Jiwa, likho Hello", "type", "Hello"],
    ["लिखो नमस्ते", "type", "नमस्ते"],
    ["agla tab", "press", "ctrl+tab"],
  ]) {
    const v = local(phrase);
    assert.equal(v.action, action);
    assert.equal(v.text, text);
  }
  assert.equal(local("upar karo").dy, -600);
  assert.equal(translateCommand("numbers dikhao"), "show numbers");
  assert.equal(translateCommand("4 pe click karo"), "click 4");
});
test("ambiguous launch, chained or negated actions stay unmatched", () => {
  for (const s of [
    "Notepad mat kholo",
    "Chrome kholo aur delete karo",
    "chrome.exe /x",
    "run cmd.exe",
  ])
    assert.equal(local(s), undefined);
});
test("encoded queries stay on allowlisted hosts", () => {
  for (const s of [
    "YouTube par AI tutorials search karo",
    "Google par &x=1# search karo",
    "YouTube https://example.org/hello",
  ]) {
    const u = new URL(search(s));
    assert.ok(["www.youtube.com", "www.google.com"].includes(u.host));
    assert.equal(u.searchParams.size, 1);
  }
  assert.equal(
    search("youtube par AI tutorials search karo"),
    "https://www.youtube.com/results?search_query=AI%20tutorials",
  );
  assert.equal(search("https://example.org/"), undefined);
});

test("opening the site is not part of the search", () => {
  for (const phrase of [
    "YouTube kholo aur lofi music search karo",
    "youtube khol ke lofi music search karo",
    "YouTube open karo and lofi music",
    "YouTube खोलो और lofi music",
  ])
    assert.equal(
      search(phrase),
      "https://www.youtube.com/results?search_query=lofi%20music",
      phrase,
    );
  assert.equal(
    search("Google kholo aur weather search karo"),
    "https://www.google.com/search?q=weather",
  );
});

test("a channel opens a search for channels, and usme is not searched", () => {
  const channels = (name) =>
    "https://www.youtube.com/results?search_query=" +
    name +
    "&sp=EgIQAg%253D%253D";
  for (const phrase of [
    "YouTube open kar do aur usme yashudeveloper channel kholo",
    "YouTube kholo aur yashudeveloper ka channel dikhao",
    "YouTube par yashudeveloper channel",
  ])
    assert.equal(search(phrase), channels("yashudeveloper"), phrase);
  const u = new URL(search("YouTube kholo aur usme a&b=1 channel kholo"));
  assert.equal(u.host, "www.youtube.com");
  assert.equal(u.searchParams.get("search_query"), "a&b=1");
  // Not a channel on Google, and verbs are not searched.
  assert.equal(
    search("Google par yashudeveloper channel"),
    "https://www.google.com/search?q=yashudeveloper%20channel",
  );
  for (const phrase of [
    "YouTube kholo aur usme lofi music chalao",
    "youtube pe lofi music play karo",
  ])
    assert.equal(
      search(phrase),
      "https://www.youtube.com/results?search_query=lofi%20music",
      phrase,
    );
});

test("a chained command splits once, after a command of its own", () => {
  const { splitCommand, followUp } = require("../app/jiwa-commands");
  assert.deepEqual(splitCommand("Notepad kholo aur usme hello likho"), [
    "Notepad kholo",
    "usme hello likho",
  ]);
  assert.deepEqual(splitCommand("Hey Jiwa, Chrome kholo phir YouTube kholo"), [
    "Chrome kholo",
    "YouTube kholo",
  ]);
  assert.deepEqual(splitCommand("calculator kholo, then type 5"), [
    "calculator kholo",
    "type 5",
  ]);
  // Text to type is never split, and a joining word alone is not a command.
  assert.deepEqual(splitCommand("likho hello aur bye"), [
    "likho hello aur bye",
  ]);
  assert.deepEqual(splitCommand("aur kuch"), ["aur kuch"]);
  // The caller runs the first part alone only when it is a command.
  const [head] = splitCommand("hello aur bye likho");
  assert.equal(local(head), undefined);
  assert.equal(
    local(splitCommand("Notepad kholo aur usme hello likho")[0]).text,
    "notepad",
  );
  assert.equal(followUp.exec("phir save karo")[1], "save karo");
  assert.equal(followUp.exec("uske baad YouTube kholo")[1], "YouTube kholo");
  assert.equal(followUp.exec("phirki"), null);
});
