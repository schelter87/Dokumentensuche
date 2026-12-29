# Dokumentensuche / Document Search

🌐 **Online ausprobieren / Try it online:** https://schelter87.github.io/Dokumentensuche/

📄 **Projektseite / Project page:** https://schelter87.github.io/Dokumentensuche/info/ · [English](https://schelter87.github.io/Dokumentensuche/info/en/)

⬇️ **Download (Windows, Linux):** https://github.com/schelter87/Dokumentensuche/releases/latest

🏠 **Alle Projekte / All projects:** https://schelter87.github.io/

🇩🇪 [Deutsch](#deutsch) · 🇬🇧 [English](#english)

| Datei / File | Inhalt / Content |
|---|---|
| `index.html` | Die Suche (Deutsch und Englisch umschaltbar) / The search (German and English) |
| `about.html` | Über / About: FAQ, Dokumentation, Einstellungen, Datenschutz, Lizenz (Deutsch, Einfache Sprache, English) – durchsuchbar |
| `assets/` | Gemeinsames CSS und JavaScript (Einstellungen, Feedback) / Shared CSS and JavaScript (settings, feedback) |
| `manifest.json`, `sw.js`, `icons/` | PWA (App-Installation, offline) / PWA (app install, offline) |
| `robots.txt`, `sitemap.xml` | Suchmaschinen / Search engines |
| `desktop/` | Desktop-Programm mit Electron (Windows, Linux) / Desktop program with Electron |
| `tauri/` | Desktop-Programm mit Tauri (Windows, Linux) / Desktop program with Tauri |
| `.github/workflows/desktop.yml` | Baut beide Programme bei jedem Tag `v*` und hängt sie an ein Release / Builds both programs for every `v*` tag |

---

## Deutsch

Die **Dokumentensuche** findet Dateien und Ordner: Sie durchsucht den **Inhalt** aller Textdateien, die **Dateinamen** aller Dateien (auch Programme, Bilder, Office, PDF) und **Ordnernamen** – in einem Ordner ebenso wie auf ganzen Laufwerken oder einem NAS. Direkt im Browser oder als Programm für Windows und Linux, ohne Upload.

### Funktionen

- **Ganze Ordner** (mit Unterordnern) oder **einzelne Dateien** wählen – auch per Ziehen und Ablegen
- **Dateitypen:** fertige Gruppen (Text, Office/PDF, Windows- und Linux-Programme/-Skripte, Quellcode, Bilder, Audio/Video, Archive) oder **Freitext mit Vorschlägen** – auch `.exe`, `.bat`, `.ps1`, `.sh`, `.desktop`, `.AppImage`, ganze Namen wie `Makefile` und Muster wie `rechnung*.pdf`
- **Ohne Suchbegriff** werden alle passenden Dateien aufgelistet (z. B. alle `.txt`-Dateien eines Laufwerks); Binärdateien werden nach Dateinamen durchsucht
- **Nur Dateien auflisten (Inhalt nicht lesen):** reine Dateiliste in Sekunden, auch auf Laufwerken und NAS
- **Blättern** durch alle Ergebnisse (50 bis 1.000 pro Seite), sortiert nach Pfad
- **Ordnerübersicht:** Baum mit Zahl der Unterordner und Dateien (direkt und gesamt), Ebenen, leere Ordner und Größe; als Text (`tree`-Stil) oder Tabelle für Excel kopieren
- **Doppelte finden:** gleicher Inhalt (SHA-256), gleicher Name und Größe oder gleicher Name; „Überzählige auswählen“
- **Größe und Änderungsdatum:** anzeigen, sortieren, filtern (in den Programmen abschaltbar, schneller auf dem NAS); **Als Tabelle kopieren**
- **Programme: Auswählen, Kopieren nach …, Verschieben nach …** – mit oder ohne Unterordner, bei gleichen Namen umbenennen/überspringen/ersetzen, Verschieben mit Rückgängig, alles im Protokoll. Löschen gibt es absichtlich nicht.
- **Ordner finden** (alle Ordner mit einem Namen, „Hier suchen“) und **Nur in Ordnern mit Namen** (Suche eingrenzen)
- **Ordner ausschließen** – vorbelegt mit Papierkörben und Systemordnern (`#recycle`, `@eaDir`, `$RECYCLE.BIN`, `.Trash*` …); ausgeschlossene Ordner werden gar nicht erst betreten
- **Fortschritt** beim Einlesen (zwei Schritte, Anzahl, Zeit) und **Abbrechen** (auch mit Esc) – wichtig bei großen Laufwerken und NAS
- **↺ Alle Eingaben zurücksetzen** mit Rückgängig
- **Fehlerbericht** (kopieren oder als Feedback melden), Erkennung abgebrochener Einlese-Vorgänge, **Protokolldatei** und **Absturz-Fenster** in den Programmen, **Speicherschutz** gegen Abstürze bei sehr vielen Dateien
- **Mehrere Suchbegriffe**, mit Komma getrennt; Wortgruppen in `"Anführungszeichen"`
- Verknüpfung **UND** (alle Begriffe in der Datei) oder **ODER** (mindestens einer)
- **Begriffe ausschließen** („Ohne diese Begriffe“)
- Groß-/Kleinschreibung beachten, nur ganze Wörter, auch im Dateinamen suchen
- Ergebnisse mit **Trefferzahl pro Begriff** und den **Zeilen mit Zeilennummer**, Treffer markiert
- Dateiliste kopieren, Ergebnisse drucken oder als PDF speichern
- Erkennt UTF-8, UTF-16 und ältere Windows-Dateien (ANSI) – Umlaute werden richtig angezeigt
- **⚙️ Einstellungen:** Farbmodus (Automatisch, Hell, Dunkel, Hoher Kontrast), **Zoom** 70–200 %, **Akzentfarbe**, **Rahmenfarbe** und **Rahmenstärke**, **Schriftart** – gespeichert im Browser
- **ℹ️ Über:** FAQ und Dokumentation auf Deutsch, in **Einfacher Sprache** und auf Englisch, mit Volltextsuche (`about.html?lang=de`, `?lang=de-einfach`, `?lang=en`)
- **💬 Feedback:** Fehler, Ideen, Barrierefreiheit, Fragen und Lob als vorausgefülltes GitHub-Issue
- Läuft **offline** und lässt sich als **App installieren**

### Benutzung

1. https://schelter87.github.io/Dokumentensuche/ öffnen – oder das Repository herunterladen und `index.html` per Doppelklick öffnen.
2. **📁 Ordner wählen** und den Ordner mit deinen Dateien auswählen.
3. Suchbegriffe eingeben. Die Ergebnisse erscheinen sofort.

### Desktop-Programme (Windows und Linux)

Fertige Programme gibt es unter **[Releases](https://github.com/schelter87/Dokumentensuche/releases)** – in zwei Ausführungen mit gleichem Funktionsumfang:

| Ausführung | Windows | Linux | Größe |
|---|---|---|---|
| **Tauri** (`tauri/`) | Installationsprogramm `…_x64-setup.exe` | `.AppImage`, `.deb` | wenige MB |
| **Electron** (`desktop/`) | portable `.exe` | `.AppImage` | rund 100 MB |

Zusätzlich zur Web-Version: **Ordnerpfad eintippen oder einfügen** (z. B. aus der Windows-Suche), Ordner-Dialog des Systems, **Hineinziehen mit Pfad**, gefundene Dateien **öffnen** oder **im Ordner zeigen**, gefundene Ordner **öffnen**.

Selbst bauen:

```bash
# Electron
cd desktop && npm install
npm start              # testen
npm run dist:win       # Windows, portable .exe  (unter Windows)
npm run dist:linux     # Linux, AppImage

# Tauri (braucht Rust; unter Linux zusätzlich libwebkit2gtk-4.1-dev, libgtk-3-dev, librsvg2-dev)
cd tauri && npm install
npm run dev            # testen
npm run build          # Installationsprogramm bzw. AppImage/.deb
```

Beide Skripte kopieren vorher die Web-Dateien aus dem Hauptordner (`desktop/copy-web.js`), damit die Oberfläche nur an einer Stelle gepflegt wird.

#### 🍎 macOS – Mithilfe gesucht!

Für macOS gibt es noch kein fertiges Programm, weil mir ein Mac und ein Apple-Entwicklerkonto fehlen. **Wer einen Mac hat und die Mac-Version bauen (und gern auch pflegen) möchte, ist herzlich willkommen!** Beide Projekte lassen sich auf dem Mac bauen (`npm run build` in `tauri/` bzw. `npx electron-builder --mac` in `desktop/`). Meldet euch über die [Issues](https://github.com/schelter87/Dokumentensuche/issues) oder schickt einen Pull Request. Bis dahin läuft die Web-Version auf dem Mac in jedem Browser.

### Große Ordner, Laufwerke und NAS

Die Dokumentensuche liest den gewählten Ordner **mit allen Unterordnern** einmal ein (1. auflisten, 2. passende Dateien lesen); danach ist jede Suche sofort fertig. Bei einem ganzen Laufwerk oder NAS kann das Einlesen **mehrere Minuten** dauern – Fortschritt und Zeit stehen bei den Ergebnissen, „Abbrechen“ geht jederzeit. Schneller geht es mit einem Unterordner, einem passenden Dateityp und „Ordner ausschließen“. Für Netzlaufwerke (`Z:\`, `\\NAS\Freigabe`, `/mnt/nas`) am besten die Desktop-Programme nutzen. Grenzen: 300.000 Dateien/Ordner pro Einlesen (Programme), 50 MB Inhalt pro Textdatei. Ausführlich: [Hilfe → Große Ordner, Laufwerke und NAS](https://schelter87.github.io/Dokumentensuche/about.html#d-large).

### Fehler und Abstürze

Tritt ein Fehler auf, erscheint oben eine Hinweisleiste mit **Fehlerbericht** (auch jederzeit über „Fehlerbericht“ unten auf jeder Seite). Den Bericht kannst du kopieren oder mit einem Klick als Feedback melden; er enthält keine Suchbegriffe, Dateinamen oder Dateiinhalte. Wurde ein Einlesen nicht abgeschlossen (z. B. nach einem Absturz), meldet die Dokumentensuche das beim nächsten Start. Ein **Speicherschutz** verhindert Abstürze bei sehr vielen Dateien: Ab rund 400 Mio. Zeichen Text werden weitere Dateien nur noch nach ihrem Namen aufgenommen.

Die Desktop-Programme schreiben zusätzlich eine **Protokolldatei** (bleibt auf dem Computer, enthält Ordnerpfade):

| Programm | Protokolldatei |
|---|---|
| Electron, Windows | `%APPDATA%\Dokumentensuche\logs\dokumentensuche.log` |
| Electron, Linux | `~/.config/Dokumentensuche/logs/dokumentensuche.log` |
| Tauri, Windows | `%LOCALAPPDATA%\io.github.schelter87.dokumentensuche\logs\dokumentensuche.log` |
| Tauri, Linux | `~/.local/share/io.github.schelter87.dokumentensuche/logs/dokumentensuche.log` |

Stürzt in Electron die Anzeige ab, erscheint statt eines leeren Fensters ein Hinweis mit „Neu laden“, „Protokoll öffnen“ und „Beenden“. Details: [Hilfe → Fehler, Abstürze und Fehlerbericht](https://schelter87.github.io/Dokumentensuche/about.html#d-errors).

### Datenschutz

Kein Server, keine Cookies, kein Tracking. Deine Dateien werden nur im Browser gelesen und nie übertragen. Gespeichert werden nur deine Einstellungen und die Sprache (localStorage). Details: [about.html#privacy](https://schelter87.github.io/Dokumentensuche/about.html#privacy).

### Feedback

Über den Knopf **💬 Feedback** in der App oder direkt in den [Issues](https://github.com/schelter87/Dokumentensuche/issues). Issues sind öffentlich – bitte keine persönlichen Daten oder Dateiinhalte.

### Lizenz

[MIT-Lizenz](LICENSE) · © 2026 schelter87. Nutzung, Änderung und Weitergabe sind erlaubt – auch kommerziell. **Bedingung:** Bei Weitergabe müssen der Copyright-Hinweis „© 2026 schelter87“ und der Lizenztext erhalten bleiben. Über einen Link auf dieses Repository freue ich mich.

---

## English

**Document Search** finds files and folders: it searches the **contents** of all text files, the **file names** of all files (including programs, images, Office, PDF) and **folder names** – in a single folder as well as on whole drives or a NAS. Right in your browser or as a program for Windows and Linux, no upload.

### Features

- Pick **whole folders** (with subfolders) or **single files** – drag and drop works too
- **File types:** ready-made groups (text, Office/PDF, Windows and Linux programs/scripts, source code, images, audio/video, archives) or **free text with suggestions** – incl. `.exe`, `.bat`, `.ps1`, `.sh`, `.desktop`, `.AppImage`, whole names like `Makefile` and patterns like `invoice*.pdf`
- **Without a search term** all matching files are listed (e.g. all `.txt` files on a drive); binary files are searched by file name
- **Only list files (do not read contents):** a plain file list in seconds, on drives and NAS too
- **Paging** through all results (50 to 1,000 per page), sorted by path
- **Folder overview:** tree with number of subfolders and files (direct and total), levels, empty folders and size; copy as text (`tree` style) or as a table for Excel
- **Find duplicates:** same content (SHA-256), same name and size, or same name; “Select surplus copies”
- **Size and modification date:** show, sort, filter (can be switched off in the programs, faster on a NAS); **Copy as table**
- **Programs: select, Copy to …, Move to …** – with or without subfolders, rename/skip/replace on name clashes, moving with undo, everything in the log. There is deliberately no delete.
- **Find folders** (all folders with a name, “Search here”) and **Only in folders named** (limit the search)
- **Exclude folders** – pre-filled with recycle bins and system folders (`#recycle`, `@eaDir`, `$RECYCLE.BIN`, `.Trash*` …); excluded folders are not entered at all
- **Progress** while loading (two steps, count, time) and **Cancel** (also Esc) – important for large drives and NAS
- **↺ Reset all inputs** with undo
- **Error report** (copy or send as feedback), detection of interrupted loading, **log file** and **crash window** in the programs, **memory protection** against crashes with very many files
- **Multiple search terms**, comma-separated; phrases in `"quotes"`
- Combine with **AND** (all terms in the file) or **OR** (at least one)
- **Exclude terms** (“Without these terms”)
- Match case, whole words only, also search file names
- Results with **match count per term** and the **lines with line numbers**, matches highlighted
- Copy the file list, print results or save them as PDF
- Detects UTF-8, UTF-16 and older Windows (ANSI) files
- **⚙️ Settings:** colour mode (automatic, light, dark, high contrast), **zoom** 70–200 %, **accent colour**, **border colour** and **border width**, **font** – stored in your browser
- **ℹ️ About:** FAQ and documentation in German, plain German and English, with full-text search
- **💬 Feedback:** bugs, ideas, accessibility, questions and praise as a pre-filled GitHub issue
- Works **offline** and can be **installed as an app**

### Desktop programs (Windows and Linux)

Ready-made programs are available under **[Releases](https://github.com/schelter87/Dokumentensuche/releases)** in two flavours: **Tauri** (installer `.exe`, `.AppImage`, `.deb`; a few MB) and **Electron** (portable `.exe`, `.AppImage`; about 100 MB). In addition to the web version they let you **type or paste a folder path**, use the system folder dialog, and **open** matching files or **show them in their folder**. Build instructions: see the German section above.

#### 🍎 macOS – help wanted!

There is no macOS build yet because I have neither a Mac nor an Apple developer account. **If you have a Mac and would like to build (and maybe maintain) the macOS version, you are very welcome!** Both projects can be built on a Mac (`npm run build` in `tauri/` or `npx electron-builder --mac` in `desktop/`). Please get in touch via [Issues](https://github.com/schelter87/Dokumentensuche/issues) or open a pull request.

### Large folders, drives and NAS

Document Search loads the chosen folder **with all subfolders** once (1. list, 2. read matching files); after that every search is instant. A whole drive or NAS can take **several minutes** to load – progress and time are shown with the results, and you can cancel at any time. Choose a subfolder, a suitable file type and “Exclude folders” to speed it up; for network drives use the desktop programs. Details: [Help → Large folders, drives and NAS](https://schelter87.github.io/Dokumentensuche/about.html?lang=en#d-large).

### Errors and crashes

When an error occurs, a notice bar with an **error report** appears (also available any time via “Error report” at the bottom of every page). You can copy the report or send it as feedback with one click; it contains no search terms, file names or file contents. If loading did not finish (e.g. after a crash), Document Search tells you on the next start. **Memory protection** prevents crashes with very many files. The desktop programs also write a **log file** (locations in the table above). Details: [Help → Errors, crashes and error report](https://schelter87.github.io/Dokumentensuche/about.html?lang=en#d-errors).

### Privacy

No server, no cookies, no tracking. Your files are only read in your browser and never transmitted.

### License

[MIT License](LICENSE) · © 2026 schelter87. Use, modification and distribution are permitted, commercially too. **Condition:** when distributing, keep the copyright notice “© 2026 schelter87” and the license text. A link back to this repository is appreciated.
