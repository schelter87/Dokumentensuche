// Kopiert die Web-Dateien aus dem Hauptordner nach web/ (für Electron in desktop/, für Tauri in tauri/).
// Aufruf: node copy-web.js [Zielordner]  – ohne Angabe: desktop/web
// Danach wird geprüft, ob jeder lokale Verweis (href/src) auf eine mitkopierte Datei zeigt.
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const target = path.resolve(process.argv[2] || path.join(__dirname, 'web'));

const FILES = ['index.html', 'about.html', 'manifest.json'];
const DIRS = ['assets', 'icons'];

fs.rmSync(target, { recursive: true, force: true });
fs.mkdirSync(target, { recursive: true });
for (const f of FILES) fs.copyFileSync(path.join(root, f), path.join(target, f));
for (const d of DIRS) fs.cpSync(path.join(root, d), path.join(target, d), { recursive: true });

const missing = [];
for (const f of FILES.filter(f => f.endsWith('.html'))) {
  const html = fs.readFileSync(path.join(target, f), 'utf8');
  for (const m of html.matchAll(/\b(?:href|src)="([^"]+)"/g)) {
    const ref = m[1];
    if (!/^[\w./-]+(?:[?#][^"\s]*)?$/.test(ref) || /^(?:https?|mailto|data|javascript):/i.test(ref)) continue;
    const rel = ref.replace(/[?#].*$/, '');
    if (rel && rel !== './' && !fs.existsSync(path.join(target, rel))) missing.push(`${f}: ${ref}`);
  }
}
if (missing.length) {
  console.error('Fehlende Dateien (bitte in copy-web.js ergänzen):\n  ' + [...new Set(missing)].join('\n  '));
  process.exit(1);
}
console.log('Web-Dateien nach ' + target + ' kopiert, alle lokalen Verweise vorhanden.');
