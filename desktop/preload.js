// Schmale Schnittstelle zwischen der Seite und dem Desktop-Programm (Electron).
// contextIsolation und sandbox bleiben an, nodeIntegration bleibt aus. Die Seite bekommt genau diese Aufrufe
// (Beschreibung in assets/native.js).
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('dsNative', {
  kind: 'electron',
  version: () => ipcRenderer.invoke('ds:version'),
  pickFolder: () => ipcRenderer.invoke('ds:pick-folder'),
  listPaths: (paths, excludes, withMeta) => ipcRenderer.invoke('ds:list-paths', (Array.isArray(paths) ? paths : []).map(String), (Array.isArray(excludes) ? excludes : []).map(String), !!withMeta),
  hashFiles: paths => ipcRenderer.invoke('ds:hash-files', (Array.isArray(paths) ? paths : []).map(String)),
  transfer: o => ipcRenderer.invoke('ds:transfer', {
    mode: o && o.mode === 'move' ? 'move' : 'copy', target: String(o && o.target || ''), keep: !!(o && o.keep), conflict: String(o && o.conflict || 'skip'),
    items: (o && Array.isArray(o.items) ? o.items : []).map(x => ({ abs: String(x.abs || ''), rel: String(x.rel || '') }))
  }),
  undoTransfer: pairs => ipcRenderer.invoke('ds:undo-transfer', (Array.isArray(pairs) ? pairs : []).map(x => ({ src: String(x.src || ''), dst: String(x.dst || '') }))),
  cancel: () => ipcRenderer.invoke('ds:cancel'),
  onProgress: cb => { ipcRenderer.on('ds:progress', (_e, p) => { try { cb({ files: +p.files || 0, dirs: +p.dirs || 0 }); } catch (e) {} }); },
  readFiles: (paths, maxSize) => ipcRenderer.invoke('ds:read-files', (Array.isArray(paths) ? paths : []).map(String), Number(maxSize) || 0),
  openPath: p => ipcRenderer.invoke('ds:open-path', String(p)),
  showInFolder: p => ipcRenderer.invoke('ds:show-in-folder', String(p)),
  openUrl: u => ipcRenderer.invoke('ds:open-url', String(u)),
  log: text => ipcRenderer.invoke('ds:log', String(text)),
  logPath: () => ipcRenderer.invoke('ds:log-path'),
  openLog: () => ipcRenderer.invoke('ds:open-log'),
  pathForFile: file => { try { return webUtils.getPathForFile(file) || ''; } catch (e) { return ''; } }
});
