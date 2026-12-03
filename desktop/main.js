// Dokumentensuche als Desktop-Programm (Electron) für Windows und Linux.
// Zusätzlich zur Web-Version: Ordnerpfad eintippen/einfügen, Ordner direkt einlesen,
// Treffer mit dem Standardprogramm öffnen oder im Explorer / Dateimanager zeigen.
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } = require('electron');
const fsp = require('fs').promises;
const path = require('path');
const { fileURLToPath } = require('url');

const WEB_DIR = path.join(__dirname, 'web');
const MAX_FILES = 200000;

function isInternal(url) {
  try {
    if (!/^file:/i.test(url)) return false;
    const rel = path.relative(WEB_DIR, fileURLToPath(url.replace(/[?#].*$/, '')));
    return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
  } catch (e) { return false; }
}
function fromOwnPage(event) {
  const url = event.senderFrame && event.senderFrame.url;
  return !!url && isInternal(url);
}
function openExternal(url) { if (/^https:\/\//i.test(url)) shell.openExternal(url); }

// Text erkennen: UTF-16 mit BOM, sonst UTF-8; ist das ungültig, Windows-1252 (ältere ANSI-Dateien)
function decode(buf) {
  if (buf[0] === 0xFF && buf[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
  if (buf[0] === 0xFE && buf[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}

// Nur Dateien, die zuletzt eingelesen wurden, dürfen geöffnet bzw. gezeigt werden
let known = new Set();

ipcMain.handle('ds:version', () => app.getVersion());
ipcMain.handle('ds:pick-folder', async event => {
  if (!fromOwnPage(event)) return null;
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});
ipcMain.handle('ds:read-folder', async (event, dir, exts, maxSize) => {
  if (!fromOwnPage(event)) return { error: 'denied', files: [] };
  try {
    const st = await fsp.stat(dir);
    if (!st.isDirectory()) return { error: 'notdir', files: [] };
  } catch (e) { return { error: e.code || 'error', files: [] }; }
  const want = exts && exts.length ? exts.map(x => x.toLowerCase()) : null;
  const files = [], next = new Set(); let skippedLarge = 0, skippedType = 0;
  async function walk(d) {
    let entries;
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    for (const en of entries) {
      if (files.length >= MAX_FILES) return;
      const abs = path.join(d, en.name);
      if (en.isDirectory()) { await walk(abs); continue; }
      if (!en.isFile()) continue;
      if (want && !want.some(x => en.name.toLowerCase().endsWith(x))) { skippedType++; continue; }
      try {
        const st = await fsp.stat(abs);
        if (maxSize && st.size > maxSize) { skippedLarge++; continue; }
        files.push({ abs, rel: path.relative(dir, abs).split(path.sep).join('/'), text: decode(await fsp.readFile(abs)) });
        next.add(abs);
      } catch (e) {}
    }
  }
  await walk(dir);
  known = next;
  return { files, skippedLarge, skippedType, error: null };
});
ipcMain.handle('ds:open-path', async (event, p) => {
  if (!fromOwnPage(event) || !known.has(p)) return false;
  return (await shell.openPath(p)) === '';
});
ipcMain.handle('ds:show-in-folder', (event, p) => {
  if (!fromOwnPage(event) || !known.has(p)) return false;
  shell.showItemInFolder(p); return true;
});
ipcMain.handle('ds:open-url', (event, u) => { if (fromOwnPage(event)) openExternal(u); });

function createWindow() {
  const win = new BrowserWindow({
    width: 1100, height: 850, minWidth: 360, minHeight: 400, show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0f1318' : '#f4f5f7',
    icon: path.join(WEB_DIR, 'icons', 'icon-512.png'),
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, preload: path.join(__dirname, 'preload.js') }
  });
  const wc = win.webContents;
  win.once('ready-to-show', () => win.show());
  wc.session.setPermissionRequestHandler((_wc, permission, cb) => cb(permission === 'clipboard-sanitized-write'));
  wc.setWindowOpenHandler(({ url }) => { if (isInternal(url)) win.loadURL(url); else openExternal(url); return { action: 'deny' }; });
  wc.on('will-navigate', (event, url) => { if (!isInternal(url)) { event.preventDefault(); openExternal(url); } });
  win.loadFile(path.join(WEB_DIR, 'index.html'));
}

Menu.setApplicationMenu(null);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(createWindow);
  app.on('window-all-closed', () => app.quit());
}
