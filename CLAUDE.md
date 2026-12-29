# Regeln für dieses Projekt

## Version
Bei jeder Änderung an `index.html`, `about.html`, `assets/`, `manifest.json` oder `icons/` die Konstante `VERSION` in `sw.js` **und** in `assets/common.js` auf dieselbe neue Zahl hochzählen (z. B. `'v1'` → `'v2'`). Sonst bekommen installierte Apps die Änderung nicht. Die Fußzeile („Web v…“) liest die Version aus `assets/common.js`.

Neue Dateien, die offline verfügbar sein sollen, in `FILES` in `sw.js` eintragen. Neue Versionen unter „Versionen“ in `about.html` in allen drei Sprachen eintragen.

## Desktop-Programme
- `desktop/` (Electron) und `tauri/` (Tauri) nutzen dieselbe Oberfläche: `desktop/copy-web.js` kopiert `index.html`, `about.html`, `manifest.json`, `assets/` und `icons/` vor jedem Build. Neue Dateien, die die Programme brauchen, dort in `FILES` bzw. `DIRS` eintragen.
- Die Schnittstelle zu den Programmen ist `window.dsNative` (Electron: `desktop/preload.js`, Tauri: `assets/native.js` + Befehle in `tauri/src-tauri/src/main.rs`). Neue Aufrufe in beiden umsetzen.
- Dateien verändern nur `transfer` (Kopieren/Verschieben) und `undoTransfer`. Sie arbeiten nur mit zuvor aufgelisteten Dateien (`known`), prüfen relative Pfade (keine `..`, keine Laufwerksangaben), überschreiben nur bei `conflict: 'replace'` und schreiben jeden Vorgang ins Protokoll. Eine Löschfunktion gibt es bewusst nicht – nicht ohne ausdrücklichen Wunsch des Nutzers einbauen.
- Größe/Datum (`listPaths(…, withMeta)`) und Prüfsummen (`hashFiles`, SHA-256) gibt es in beiden Programmen; die Web-Version nimmt dafür das File-Objekt (`d.file`).
- Programmversion gleichzeitig in `desktop/package.json`, `tauri/package.json`, `tauri/src-tauri/Cargo.toml` und `tauri/src-tauri/tauri.conf.json` ändern. Ein Release entsteht durch einen Tag `v<Version>` (Workflow `.github/workflows/desktop.yml`).
- Kein macOS-Build (kein Mac vorhanden); Mithilfe ist in README und „Über“ ausdrücklich erwünscht.

## Fehlerbericht und Speicherschutz
- Fehler sammelt `assets/common.js` (`DS.addLog`, Speicher `dokumentensuche-log`); laufendes Einlesen wird in `dokumentensuche-job` vermerkt (`DS.jobMark` / `DS.jobClear` in `assets/app.js`). Nichts davon darf Suchbegriffe, Dateinamen oder Dateiinhalte enthalten.
- Protokolldatei der Programme: Electron `desktop/main.js` (`log()`), Tauri `tauri/src-tauri/src/main.rs` (`log()`); Orte stehen in `about.html` (#d-errors) und in der README – bei Änderungen dort mitpflegen.
- Speicherschutz: `TEXT_BUDGET` in `assets/app.js` (Text gesamt) und 64 MB pro `readFiles`-Aufruf (`CHUNK_BYTES` in Electron und Tauri). Werte in der Hilfe (#d-errors, #d-large) aktuell halten.

## Projektseite (info/)
- `info/index.html` (Deutsch) und `info/en/index.html` (Englisch) sind die Übersichtsseite mit Download, aufgebaut wie die Projektseite von repo2social. Beide Sprachen immer gemeinsam ändern.
- Bei einem neuen Release dort die Version (Fußzeile und `softwareVersion` im JSON-LD) anpassen. Neue Funktionen als Kachel unter „Funktionen“ ergänzen.
- Screenshots liegen in `info/img/` (je `-de.webp` und `-en.webp`, 1280 × 800).
- Die Schrift Atkinson Hyperlegible liegt in `info/fonts/` (SIL Open Font License, Lizenztext daneben).

## Über-Seite
`about.html` enthält die Hilfe in drei Sprachen (`md-de`, `md-de-einfach`, `md-en`). Alle drei haben dieselben ids in derselben Reihenfolge. Neue Funktionen immer in allen drei Sprachen dokumentieren.

## Google-Bestätigungsdatei
Eine Datei `google….html` im Hauptverzeichnis (Google Search Console) nie löschen, umbenennen oder ändern. Sie gehört nicht in `FILES` in `sw.js`.

## Commit und Push
Vor jedem Commit und vor jedem Push auf die ausdrückliche Freigabe des Nutzers warten. Eine Freigabe gilt nur für den jeweiligen Vorgang.

## Sprache
Antworten immer auf Deutsch.
