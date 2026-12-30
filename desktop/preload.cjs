const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("hatch", {
  request: (method, args, agent) =>
    ipcRenderer.invoke("hatch:request", method, args, agent),
  listen: (handler) => {
    ipcRenderer.on("hatch:event", (_, event) => handler(event));
  },
});
