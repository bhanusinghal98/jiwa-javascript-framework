const { contextBridge, ipcRenderer: ipc } = require("electron");
contextBridge.exposeInMainWorld("menuBridge", {
  items: (fn) => {
    ipc.on("menu:items", (_, data) => fn(data));
  },
  size: (height) => ipc.send("menu:size", height),
  choose: (id) => ipc.send("menu:choose", id),
});
