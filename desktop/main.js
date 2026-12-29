// Dokumentensuche als Desktop-Programm (Electron) für Windows und Linux.
// Zusätzlich zur Web-Version: Ordnerpfad eintippen/einfügen, Ordner direkt einlesen,
// Treffer mit dem Standardprogramm öffnen oder im Explorer / Dateimanager zeigen.
// Fehler und Abstürze landen in einer Protokolldatei (Ordner „logs“ im Programmdaten-Ordner);
// stürzt die Anzeige ab, erscheint ein Fenster mit Grund und „Neu laden“ statt eines leeren Bildschirms.
const { app, BrowserWindow, Menu, dialog, ipcMain, nativeTheme, shell, crashReporter } = require('electron');
const fs = require('fs');
const crypto = require('crypto');
const fsp = fs.promises;
const os = require('os');
const path = require('path');
const { fileURLToPath } = require('url');

const WEB_DIR = path.join(__dirname, 'web');

/* ---------- Protokoll ---------- */
// Windows: %APPDATA%\Dokumentensuche\logs\dokumentensuche.log · Linux: ~/.config/Dokumentensuche/logs/dokumentensuche.log
const LOG_DIR = path.join(app.getPath('userData'), 'logs');
const LOG_FILE = path.join(LOG_DIR, 'dokumentensuche.log');
const LOG_MAX = 1024 * 1024;
function log(line) {
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true });
    try { if (fs.statSync(LOG_FILE).size > LOG_MAX) fs.renameSync(LOG_FILE, path.join(LOG_DIR, 'dokumentensuche.old.log')); } catch (e) {}
    fs.appendFileSync(LOG_FILE, new Date().toISOString() + ' ' + String(line).replace(/\r?\n/g, '\n    ') + '\n');
  } catch (e) {}
}
const mb = n => Math.round(n / 1048576) + ' MB';
function memInfo() {
  let s = 'RAM gesamt ' + mb(os.totalmem()) + ', frei ' + mb(os.freemem());
  try { s += ' · Prozesse: ' + app.getAppMetrics().map(m => m.type + ' ' + mb((m.memory && m.memory.workingSetSize || 0) * 1024)).join(', '); } catch (e) {}
  return s;
}
// Absturzberichte (Minidumps) nur lokal speichern, nichts wird hochgeladen
try { crashReporter.start({ uploadToServer: false }); } catch (e) {}
// Anzeige darf den von Electron höchstens möglichen Speicher (rund 4 GB) nutzen
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=4096');
process.on('uncaughtException', err => {
  log('FEHLER (Hauptprozess): ' + (err && err.stack || err));
  try { dialog.showErrorBox('Dokumentensuche – Fehler', String(err && err.message || err) + '\n\nProtokoll: ' + LOG_FILE); } catch (e) {}
});
process.on('unhandledRejection', err => log('FEHLER (Hauptprozess, Promise): ' + (err && err.stack || err)));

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
const SNIFF = 8000, MAX_ENTRIES = 300000, CHUNK_BYTES = 64 * 1024 * 1024;

// Nur zuletzt aufgelistete Dateien und Ordner dürfen gelesen, geöffnet oder gezeigt werden
let known = new Set();

ipcMain.handle('ds:version', () => app.getVersion());
ipcMain.handle('ds:pick-folder', async event => {
  if (!fromOwnPage(event)) return null;
  const r = await dialog.showOpenDialog(BrowserWindow.fromWebContents(event.sender), { properties: ['openDirectory'] });
  return r.canceled || !r.filePaths.length ? null : r.filePaths[0];
});

// Ordner ausschließen: exakter Name (ohne Groß-/Kleinschreibung) oder Muster mit * und ?
function excluder(list) {
  const res = (list || []).map(x => String(x).trim().toLowerCase()).filter(Boolean)
    .map(x => new RegExp('^' + x.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'));
  return name => res.some(r => r.test(name.toLowerCase()));
}
let cancelList = false;
ipcMain.handle('ds:cancel', event => { if (fromOwnPage(event)) cancelList = true; });

// Ablauf wie in tauri/src-tauri/src/main.rs: erst auflisten, die Seite filtert nach Dateityp, dann Inhalte lesen.
// Beim Auflisten: ausgeschlossene Ordner nicht betreten, Fortschritt alle 250 ms an die Seite, Abbruch möglich.
ipcMain.handle('ds:list-paths', async (event, paths, excludes, withMeta) => {
  if (!fromOwnPage(event)) return { error: 'denied', files: [], dirs: [] };
  cancelList = false;
  const isEx = excluder(excludes);
  const items = [];
  for (const p of paths) { try { items.push({ p, st: await fsp.stat(p) }); } catch (e) {} }
  if (!items.length) return { error: 'notfound', files: [], dirs: [] };
  const single = items.length === 1 && items[0].st.isDirectory();
  const files = [], dirs = [], next = new Set();
  let excluded = 0, truncated = false, last = Date.now();
  const rel = (base, abs) => path.relative(base, abs).split(path.sep).join('/');
  const progress = () => { if (Date.now() - last >= 250) { last = Date.now(); if (!event.sender.isDestroyed()) event.sender.send('ds:progress', { files: files.length, dirs: dirs.length }); } };
  // Größe und Änderungsdatum (withMeta): je Ordner bis zu 32 Abfragen gleichzeitig – auf Netzlaufwerken deutlich schneller als nacheinander
  async function meta(list) {
    for (let i = 0; i < list.length; i += 32) {
      await Promise.all(list.slice(i, i + 32).map(async f => { try { const st = await fsp.stat(f.abs); f.size = st.size; f.mtime = Math.round(st.mtimeMs); } catch (e) {} }));
    }
  }
  async function walk(d, base) {
    let entries;
    try { entries = await fsp.readdir(d, { withFileTypes: true }); } catch (e) { return; }
    const here = [];
    for (const en of entries) {
      if (cancelList) return;
      if (files.length + dirs.length >= MAX_ENTRIES) { truncated = true; break; }
      const abs = path.join(d, en.name);
      if (en.isDirectory()) {
        if (isEx(en.name)) { excluded++; continue; }
        dirs.push({ abs, rel: rel(base, abs) }); next.add(abs); progress(); await walk(abs, base);
      } else if (en.isFile()) { const f = { abs, rel: rel(base, abs), size: null, mtime: null }; files.push(f); here.push(f); next.add(abs); progress(); }
    }
    if (withMeta && here.length && !cancelList) await meta(here);
  }
  for (const { p, st } of items) {
    if (cancelList || truncated) break;
    const base = single ? p : path.dirname(p);
    if (st.isFile()) { files.push({ abs: p, rel: rel(base, p), size: withMeta ? st.size : null, mtime: withMeta ? Math.round(st.mtimeMs) : null }); next.add(p); }
    else if (st.isDirectory()) { if (!single) dirs.push({ abs: p, rel: rel(base, p) }); next.add(p); await walk(p, base); }
  }
  const rootDir = single ? items[0].p : null;
  log('Auflisten: ' + paths.join(' | ') + ' → ' + files.length + ' Dateien, ' + dirs.length + ' Ordner, ' + excluded + ' ausgeschlossen' + (truncated ? ', GRENZE ERREICHT' : '') + (cancelList ? ', ABGEBROCHEN' : '') + ' · ' + memInfo());
  if (cancelList) return { files: [], dirs: [], rootDir, error: null, cancelled: true, truncated, excluded };
  known = next;
  return { files, dirs, rootDir, error: null, cancelled: false, truncated, excluded };
});
ipcMain.handle('ds:read-files', async (event, paths, maxSize) => {
  if (!fromOwnPage(event)) return [];
  // Höchstens etwa 64 MB Text pro Aufruf zurückgeben (sonst kann eine einzige Antwort mehrere GB groß werden);
  // die Seite fragt dann mit den restlichen Dateien weiter.
  const out = []; let bytes = 0;
  for (const p of paths) {
    if (out.length && bytes >= CHUNK_BYTES) break;
    if (!known.has(p)) { out.push({ text: null, bin: false, big: false }); continue; }
    let fh;
    try {
      fh = await fsp.open(p, 'r');
      const st = await fh.stat();
      const head = Buffer.alloc(Math.min(SNIFF, st.size));
      await fh.read(head, 0, head.length, 0);
      if (isBinary(head)) out.push({ text: null, bin: true, big: false });
      else if (maxSize && st.size > maxSize) out.push({ text: null, bin: false, big: true });
      else { bytes += st.size; out.push({ text: decode(await fh.readFile()), bin: false, big: false }); }
    } catch (e) { out.push({ text: null, bin: false, big: false }); }
    finally { if (fh) await fh.close().catch(() => {}); }
  }
  return out;
});
// Prüfsumme (SHA-256) je Datei, für „Doppelte finden“ (gleicher Inhalt)
ipcMain.handle('ds:hash-files', async (event, paths) => {
  if (!fromOwnPage(event)) return [];
  const out = [];
  for (const p of paths) {
    if (!known.has(p)) { out.push(null); continue; }
    try {
      out.push(await new Promise((res, rej) => {
        const h = crypto.createHash('sha256'), st = fs.createReadStream(p);
        st.on('data', c => h.update(c)); st.on('error', rej); st.on('end', () => res(h.digest('hex')));
      }));
    } catch (e) { out.push(null); }
  }
  return out;
});

/* ---------- Kopieren und Verschieben ----------
 * items: [{ abs, rel }] – nur zuvor aufgelistete Dateien. rel (relativer Pfad ab dem eingelesenen Ordner) wird nur bei
 * „Ordnerstruktur beibehalten“ verwendet und darf keine „..“, Laufwerksangaben oder absoluten Pfade enthalten.
 * conflict: 'skip' | 'rename' | 'replace'. Gelöscht wird nie etwas – außer der Quelldatei beim Verschieben. */
function safeRel(rel) {
  const parts = String(rel || '').split(/[\\/]+/).filter(Boolean);
  if (!parts.length || parts.some(x => x === '..' || x === '.' || /:/.test(x))) return null;
  return parts;
}
async function exists(p) { try { await fsp.lstat(p); return true; } catch (e) { return false; } }
// Ordner nur anlegen, wenn er fehlt. Wichtig für Laufwerke wie E:\ – mkdir mit recursive meldet dort unter Windows EPERM.
async function ensureDir(d) { try { if ((await fsp.stat(d)).isDirectory()) return; } catch (e) {} await fsp.mkdir(d, { recursive: true }); }
// „E:“ ohne \ meint unter Windows den aktuellen Ordner auf E: – gemeint ist das Laufwerk selbst
const fixTarget = t => /^[A-Za-z]:$/.test(t) ? t + path.sep : t;
async function freeName(p) {
  const dir = path.dirname(p), ext = path.extname(p), stem = path.basename(p, ext);
  for (let i = 2; i < 10000; i++) { const c = path.join(dir, stem + ' (' + i + ')' + ext); if (!(await exists(c))) return c; }
  throw new Error('no free name');
}
// Fehler mit Arbeitsschritt versehen (rename, copy, remove, mkdir) – steht im Ergebnis und im Protokoll
const step = (name, fn) => fn().catch(e => { if (!e.step) e.step = name; throw e; });
async function copyKeepTime(src, dst, overwrite) {
  await step('copy', () => fsp.copyFile(src, dst, overwrite ? 0 : fs.constants.COPYFILE_EXCL));
  try { const st = await fsp.stat(src); await fsp.utimes(dst, st.atime, st.mtime); } catch (e) {}
}
async function moveFile(src, dst, overwrite) {
  let first;
  try { await fsp.rename(src, dst); return; }
  catch (e) { if (e.code === 'ENOENT') { e.step = 'rename'; throw e; } first = e; }
  // Umbenennen ging nicht (anderes Laufwerk, unter Windows teils auch „kein Zugriff“): kopieren, dann Original
  // entfernen; klappt das Entfernen nicht, Kopie wieder weg – so geht nie eine Datei verloren
  await copyKeepTime(src, dst, overwrite);
  try { await fsp.unlink(src); } catch (e) { try { await fsp.unlink(dst); } catch (x) {} e.step = 'remove'; e.first = first && first.code; throw e; }
}
const failInfo = (r, e) => { r.msg = e.code || e.message || String(e); r.os = typeof e.errno === 'number' ? e.errno : null; r.step = e.step || ''; };
const failLog = x => '\n  Fehler ' + x.msg + (x.os != null ? ' (' + x.os + ')' : '') + (x.step ? ' beim Schritt ' + x.step : '') + ': ' + x.src;
ipcMain.handle('ds:transfer', async (event, o) => {
  if (!fromOwnPage(event)) return { error: 'denied', results: [] };
  const mode = o && o.mode === 'move' ? 'move' : 'copy', conflict = ['skip', 'rename', 'replace'].includes(o && o.conflict) ? o.conflict : 'skip';
  const target = fixTarget(String(o && o.target || '').trim());
  try { if (!target || !(await fsp.stat(target)).isDirectory()) return { error: 'target', results: [] }; } catch (e) { return { error: 'target', results: [] }; }
  known.add(target); // damit „Zielordner öffnen“ geht
  const results = [];
  for (const it of (o.items || [])) {
    const src = String(it.abs || ''), r = { src, dst: null, status: 'error', msg: '' };
    try {
      if (!known.has(src)) throw Object.assign(new Error('unknown'), { code: 'UNKNOWN' });
      let dst;
      if (o.keep) { const parts = safeRel(it.rel); if (!parts) throw Object.assign(new Error('bad path'), { code: 'BADPATH' }); dst = path.join(target, ...parts); }
      else dst = path.join(target, path.basename(src));
      let same = path.resolve(dst) === path.resolve(src);
      try { same = same || (await fsp.realpath(dst)) === (await fsp.realpath(src)); } catch (e) {}
      if (same) { r.dst = dst; r.status = 'same'; results.push(r); continue; }
      await step('mkdir', () => ensureDir(path.dirname(dst)));
      if (await exists(dst)) {
        if (conflict === 'skip') { r.dst = dst; r.status = 'skipped'; r.msg = 'exists'; results.push(r); continue; }
        if (conflict === 'rename') dst = await freeName(dst);
      }
      if (mode === 'copy') await copyKeepTime(src, dst, conflict === 'replace');
      else await moveFile(src, dst, conflict === 'replace');
      known.add(dst); if (mode === 'move') known.delete(src);
      r.dst = dst; r.status = 'ok';
    } catch (e) { failInfo(r, e); }
    results.push(r);
  }
  const c = st => results.filter(x => x.status === st).length;
  log((mode === 'move' ? 'Verschieben' : 'Kopieren') + ' nach ' + target + ' (' + (o.keep ? 'mit Ordnerstruktur' : 'flach') + ', gleiche Namen: ' + conflict + '): ' +
    c('ok') + ' ok, ' + c('skipped') + ' übersprungen, ' + c('same') + ' unverändert, ' + c('error') + ' Fehler' +
    results.filter(x => x.status === 'error').slice(0, 20).map(failLog).join(''));
  return { error: null, results };
});
// Verschieben rückgängig: jede Datei von dst zurück nach src (nur wenn src frei ist)
ipcMain.handle('ds:undo-transfer', async (event, pairs) => {
  if (!fromOwnPage(event)) return [];
  const out = [];
  for (const pr of (pairs || [])) {
    const src = String(pr.src || ''), dst = String(pr.dst || ''), r = { src, dst, status: 'error', msg: '' };
    try {
      if (!known.has(dst)) throw Object.assign(new Error('unknown'), { code: 'UNKNOWN' });
      if (await exists(src)) { r.status = 'skipped'; r.msg = 'exists'; out.push(r); continue; }
      await step('mkdir', () => ensureDir(path.dirname(src)));
      await moveFile(dst, src, false);
      known.add(src); known.delete(dst); r.status = 'ok';
    } catch (e) { failInfo(r, e); }
    out.push(r);
  }
  log('Verschieben rückgängig: ' + out.filter(x => x.status === 'ok').length + ' ok, ' + out.filter(x => x.status !== 'ok').length + ' nicht möglich' + out.filter(x => x.status === 'error').slice(0, 20).map(failLog).join(''));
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

ipcMain.handle('ds:log', (event, text) => { if (fromOwnPage(event)) log('Seite: ' + String(text).slice(0, 4000)); });
ipcMain.handle('ds:log-path', () => LOG_FILE);
ipcMain.handle('ds:open-log', async event => { if (!fromOwnPage(event)) return false; log('Protokoll geöffnet'); return (await shell.openPath(LOG_FILE)) === ''; });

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
  // Absturz der Anzeige: Grund protokollieren und ein Fenster mit Auswahl zeigen statt eines leeren Bildschirms
  let expectedCrash = false;
  wc.on('render-process-gone', async (_e, details) => {
    if (expectedCrash) { expectedCrash = false; log('Anzeige auf Wunsch neu gestartet'); return; }
    const reason = details && details.reason, code = details && details.exitCode;
    log('ABSTURZ der Anzeige: Grund ' + reason + ', Code ' + code + ' · ' + memInfo() + ' · Absturzberichte: ' + app.getPath('crashDumps'));
    if (win.isDestroyed()) return;
    const oom = reason === 'oom';
    const r = await dialog.showMessageBox(win, {
      type: 'error', title: 'Dokumentensuche – Absturz', noLink: true,
      message: oom ? 'Die Anzeige ist abgestürzt, weil der Arbeitsspeicher nicht gereicht hat.' : 'Die Anzeige ist abgestürzt (Grund: ' + reason + ').',
      detail: 'Das passiert am ehesten beim Einlesen sehr vieler oder sehr großer Dateien, z. B. eines ganzen Laufwerks oder NAS. ' +
        'Wähle dann einen Unterordner, grenze die Dateitypen ein oder schließe Ordner aus.\n\nEin Bericht wurde gespeichert:\n' + LOG_FILE,
      buttons: ['Neu laden', 'Protokoll öffnen', 'Beenden'], defaultId: 0, cancelId: 0
    });
    if (r.response === 1) shell.openPath(LOG_FILE);
    if (r.response === 2) app.quit(); else if (!win.isDestroyed()) win.reload();
  });
  // Hängt die Anzeige, nachfragen statt einfrieren
  wc.on('unresponsive', async () => {
    log('Anzeige reagiert nicht · ' + memInfo());
    if (win.isDestroyed()) return;
    const r = await dialog.showMessageBox(win, {
      type: 'warning', title: 'Dokumentensuche reagiert nicht', noLink: true,
      message: 'Die Dokumentensuche reagiert gerade nicht.',
      detail: 'Beim Einlesen sehr großer Ordner kann das kurz vorkommen. Du kannst warten oder die Anzeige neu laden (das laufende Einlesen geht dabei verloren).',
      buttons: ['Warten', 'Neu laden'], defaultId: 0, cancelId: 0
    });
    if (r.response === 1 && !win.isDestroyed()) { expectedCrash = true; wc.forcefullyCrashRenderer(); wc.reload(); }
  });
  wc.on('responsive', () => log('Anzeige reagiert wieder'));
  // Fehlermeldungen der Seite ins Protokoll (alte und neue Electron-Schreibweise)
  wc.on('console-message', (ev, level, message, line, source) => {
    const L = ev && ev.level !== undefined ? ev.level : level, M = ev && ev.message !== undefined ? ev.message : message;
    if (L === 'error' || L === 3) log('Konsole: ' + M);
  });
  wc.on('did-fail-load', (_e, code, desc) => log('Laden fehlgeschlagen: ' + code + ' ' + desc));
  win.loadFile(path.join(WEB_DIR, 'index.html'));
}

Menu.setApplicationMenu(null);
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { const w = BrowserWindow.getAllWindows()[0]; if (w) { if (w.isMinimized()) w.restore(); w.focus(); } });
  app.whenReady().then(() => { log('Start: Dokumentensuche ' + app.getVersion() + ' (Electron ' + process.versions.electron + ') · ' + process.platform + ' ' + os.release() + ' · ' + memInfo()); createWindow(); });
  app.on('child-process-gone', (_e, d) => log('Hilfsprozess beendet: ' + d.type + ', Grund ' + d.reason + ', Code ' + d.exitCode));
  app.on('before-quit', () => log('Beendet'));
  app.on('window-all-closed', () => app.quit());
}
