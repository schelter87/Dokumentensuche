// Schmale Schnittstelle zwischen der Seite und dem Desktop-Programm (Electron).
// contextIsolation und sandbox bleiben an, nodeIntegration bleibt aus. Die Seite bekommt genau diese Aufrufe.
'use strict';
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('dsNative', {
  kind: 'electron',
  version: () => ipcRenderer.invoke('ds:version'),
  pickFolder: () => ipcRenderer.invoke('ds:pick-folder'),
  readFolder: (dir, exts, maxSize) => ipcRenderer.invoke('ds:read-folder', String(dir), Array.isArray(exts) ? exts.map(String) : null, Number(maxSize) || 0),
  openPath: p => ipcRenderer.invoke('ds:open-path', String(p)),
  showInFolder: p => ipcRenderer.invoke('ds:show-in-folder', String(p)),
  openUrl: u => ipcRenderer.invoke('ds:open-url', String(u))
});
