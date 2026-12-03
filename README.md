# Dokumentensuche / Document Search

🌐 **Online ausprobieren / Try it online:** https://schelter87.github.io/Dokumentensuche/

🇩🇪 [Deutsch](#deutsch) · 🇬🇧 [English](#english)

| Datei / File | Inhalt / Content |
|---|---|
| `index.html` | Die Suche (Deutsch und Englisch umschaltbar) / The search (German and English) |
| `about.html` | Über / About: FAQ, Dokumentation, Einstellungen, Datenschutz, Lizenz (Deutsch, Einfache Sprache, English) – durchsuchbar |
| `assets/` | Gemeinsames CSS und JavaScript (Einstellungen, Feedback) / Shared CSS and JavaScript (settings, feedback) |
| `manifest.json`, `sw.js`, `icons/` | PWA (App-Installation, offline) / PWA (app install, offline) |
| `robots.txt`, `sitemap.xml` | Suchmaschinen / Search engines |

---

## Deutsch

Die **Dokumentensuche** durchsucht viele Textdateien auf einmal nach Begriffen – direkt im Browser, ohne Installation, ohne Upload.

### Funktionen

- **Ganze Ordner** (mit Unterordnern) oder **einzelne Dateien** wählen – auch per Ziehen und Ablegen
- **Dateityp-Filter:** nur `.txt`, gängige Textdateien, alle Dateien oder eigene Endungen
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

### Datenschutz

Kein Server, keine Cookies, kein Tracking. Deine Dateien werden nur im Browser gelesen und nie übertragen. Gespeichert werden nur deine Einstellungen und die Sprache (localStorage). Details: [about.html#privacy](https://schelter87.github.io/Dokumentensuche/about.html#privacy).

### Feedback

Über den Knopf **💬 Feedback** in der App oder direkt in den [Issues](https://github.com/schelter87/Dokumentensuche/issues). Issues sind öffentlich – bitte keine persönlichen Daten oder Dateiinhalte.

### Lizenz

[MIT-Lizenz](LICENSE) · © 2026 schelter87. Nutzung, Änderung und Weitergabe sind erlaubt – auch kommerziell. **Bedingung:** Bei Weitergabe müssen der Copyright-Hinweis „© 2026 schelter87“ und der Lizenztext erhalten bleiben. Über einen Link auf dieses Repository freue ich mich.

---

## English

**Document Search** searches many text files for terms at once – right in your browser, no installation, no upload.

### Features

- Pick **whole folders** (with subfolders) or **single files** – drag and drop works too
- **File type filter:** `.txt` only, common text files, all files or custom extensions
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

### Privacy

No server, no cookies, no tracking. Your files are only read in your browser and never transmitted.

### License

[MIT License](LICENSE) · © 2026 schelter87. Use, modification and distribution are permitted, commercially too. **Condition:** when distributing, keep the copyright notice “© 2026 schelter87” and the license text. A link back to this repository is appreciated.
