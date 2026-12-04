// Schmale Schnittstelle zwischen der Seite und dem Desktop-Programm (Electron).
// contextIsolation und sandbox bleiben an, nodeIntegration bleibt aus. Die Seite bekommt genau diese Aufrufe
// (Beschreibung in assets/native.js).
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('dsNative', {
  kind: 'electron',
  version: () => ipcRenderer.invoke('ds:version'),
  pickFolder: () => ipcRenderer.invoke('ds:pick-folder'),
  listPaths: paths => ipcRenderer.invoke('ds:list-paths', (Array.isArray(paths) ? paths : []).map(String)),
  readFiles: (paths, maxSize) => ipcRenderer.invoke('ds:read-files', (Array.isArray(paths) ? paths : []).map(String), Number(maxSize) || 0),
  openPath: p => ipcRenderer.invoke('ds:open-path', String(p)),
  showInFolder: p => ipcRenderer.invoke('ds:show-in-folder', String(p)),
  openUrl: u => ipcRenderer.invoke('ds:open-url', String(u)),
  pathForFile: file => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; } }
});
