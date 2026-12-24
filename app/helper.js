// The tile that people drag into a list in System Settings.
const $ = (id) => document.getElementById(id);
let kind = "ctl";
$("tile").ondragstart = (event) => {
  event.preventDefault();
  sky.send("drag");
};
// Dragging always has another way: Finder shows Opensky, and the + button
// below the list adds it.
$("tile").onclick = () => {
  $("text").textContent = tr(
    "Press + below the list, then choose Opensky. Finder shows where it is.",
  );
  sky.send("reveal");
};
$("later").onclick = () => sky.send("later");
sky.on((name, state) => {
  if (name !== "access") return;
  const [input, screen] = $("pips").children;
  input.className = state.input === "ready" ? "now" : "";
  screen.className = state.screen === "ready" ? "now" : "";
});
sky.invoke("setup", "helperKind").then(async (now) => {
  kind = now;
  const prefs = await sky.invoke("settings");
  setPlatform(prefs.platform);
  setUiLanguage(prefs.locale);
  $("title").textContent = tr("Drag Opensky into the list");
  $("text").textContent = tr(
    kind === "ctl"
      ? "This turns on “Click and type”. Your Mac may ask for Touch ID."
      : "This turns on “See your screen”. If your Mac offers “Quit & Reopen”, choose it.",
  );
  $("later").textContent = tr("Not now");
  $("tile").setAttribute("aria-label", tr("Add Opensky to the list"));
});
