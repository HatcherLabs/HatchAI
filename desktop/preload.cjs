const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("hatch", {
  request: (method, args) => ipcRenderer.invoke("hatch:request", method, args),
  listen: (handler) => {
    ipcRenderer.on("hatch:event", (_, event) => handler(event));
  },
});
