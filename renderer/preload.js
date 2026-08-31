const { contextBridge, ipcRenderer } = require("electron")

contextBridge.exposeInMainWorld("widget", {
  onData: (callback) => ipcRenderer.on("widget:data", (_event, data) => callback(data)),
  onMoveMode: (callback) => ipcRenderer.on("widget:moveMode", (_event, enabled) => callback(enabled)),
  reportSize: (size) => ipcRenderer.send("widget:size", size),
})
