const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("jiwaIsland", {
  onView: (fn) => ipcRenderer.on("island:view", (_, view) => fn(view)),
  onLevel: (fn) => ipcRenderer.on("island:level", (_, level) => fn(level)),
  onSizes: (fn) => ipcRenderer.on("island:sizes", (_, sizes) => fn(sizes)),
  mouse: (over) => ipcRenderer.send("island:mouse", over === true),
  close: () => ipcRenderer.send("island:close"),
  open: () => ipcRenderer.send("island:open"),
});
