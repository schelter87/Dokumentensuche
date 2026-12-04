// Dokumentensuche als Desktop-Programm (Electron) für Windows und Linux.
// Zusätzlich zur Web-Version: Ordnerpfad eintippen/einfügen, Ordner direkt einlesen,
// Treffer mit dem Standardprogramm öffnen oder im Explorer / Dateimanager zeigen.
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell } = require('electron');
const fsp = require('fs').promises;
const path = require('path');
const { fileURLToPath } = require('url');

const WEB_DIR = path.join(__dirname, 'web');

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
  if (buf[0] === 0xEF && buf[1] === 0xBB && buf[2] === 0xBF) buf = buf.subarray(3);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
}
// Binärdatei (Programm, Bild, Office, PDF …): Null-Byte in den ersten 8000 Bytes, außer bei UTF-16 mit BOM
function isBinary(head) {
  if ((head[0] === 0xFF && head[1] === 0xFE) || (head[0] === 0xFE && head[1] === 0xFF)) return false;
  return head.includes(0);
}
const SNIFF = 8000, MAX_ENTRIES = 300000;

// Nur zuletzt aufgelistete Dateien und Ordner dürfen gelesen, geöffnet oder gezeigt werden
let known = new Set();

ipcMain.handle('ds:version', () => app.getVersion());
ipcMain.handle('ds:pick-folder', async event => {
  if (!fromOwnPage(event)) return null;
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});

// Ablauf wie in tauri/src-tauri/src/main.rs: erst auflisten, die Seite filtert nach Dateityp, dann Inhalte lesen
ipcMain.handle('ds:list-paths', async (event, paths) => {
  if (!fromOwnPage(event)) return { error: 'denied', files: [], dirs: [] };
  const items = [];
  for (const p of paths) { try { items.push({ p, st: await fsp.stat(p) }); } catch (e) {} }
  if (!items.length) return { error: 'notfound', files: [], dirs: [] };
  const single = items.length === 1 && items[0].st.isDirectory();
  const files = [], dirs = [], next = new Set();
  const rel = (base, abs) => path.relative(base, abs).split(path.sep).join('/');
  async function walk(d, base) {
    let entries;
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    for (const en of entries) {
      if (files.length + dirs.length >= MAX_ENTRIES) return;
      const abs = path.join(d, en.name);
      if (en.isDirectory()) { dirs.push({ abs, rel: rel(base, abs) }); next.add(abs); await walk(abs, base); }
      else if (en.isFile()) {
        let size = 0; try { size = (await fsp.stat(abs)).size; } catch (e) {}
        files.push({ abs, rel: rel(base, abs), size }); next.add(abs);
      }
    }
  }
  for (const { p, st } of items) {
    const base = single ? p : path.dirname(p);
    if (st.isFile()) { files.push({ abs: p, rel: rel(base, p), size: st.size }); next.add(p); }
    else if (st.isDirectory()) { if (!single) dirs.push({ abs: p, rel: rel(base, p) }); next.add(p); await walk(p, base); }
  }
  known = next;
  return { files, dirs, rootDir: single ? items[0].p : null, error: null };
});
ipcMain.handle('ds:read-files', async (event, paths, maxSize) => {
  if (!fromOwnPage(event)) return [];
  const out = [];
  for (const p of paths) {
    if (!known.has(p)) { out.push({ text: null, bin: false, big: false }); continue; }
    let fh;
    try {
      fh = await fsp.open(p, 'r');
      const st = await fh.stat();
      const head = Buffer.alloc(Math.min(SNIFF, st.size));
      await fh.read(head, 0, head.length, 0);
      if (isBinary(head)) out.push({ text: null, bin: true, big: false });
      else if (maxSize && st.size > maxSize) out.push({ text: null, bin: false, big: true });
      else out.push({ text: decode(await fh.readFile()), bin: false, big: false });
    } catch (e) { out.push({ text: null, bin: false, big: false }); }
    finally { if (fh) await fh.close().catch(() => {}); }
  }
  return out;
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
