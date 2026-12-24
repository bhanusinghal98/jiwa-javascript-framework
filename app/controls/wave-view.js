// Draws the microphone level on the question. It has no access to the answer.
const view = new Wave(document.getElementById("wave"));
document.addEventListener("level", (event) => {
  view.start();
  view.set(event.detail);
});
