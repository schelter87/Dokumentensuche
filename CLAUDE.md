# Regeln für dieses Projekt

## Version
Bei jeder Änderung an `index.html`, `about.html`, `assets/`, `manifest.json` oder `icons/` die Konstante `VERSION` in `sw.js` **und** in `assets/common.js` auf dieselbe neue Zahl hochzählen (z. B. `'v1'` → `'v2'`). Sonst bekommen installierte Apps die Änderung nicht. Die Fußzeile („Web v…“) liest die Version aus `assets/common.js`.

Neue Dateien, die offline verfügbar sein sollen, in `FILES` in `sw.js` eintragen. Neue Versionen unter „Versionen“ in `about.html` in allen drei Sprachen eintragen.

## Über-Seite
`about.html` enthält die Hilfe in drei Sprachen (`md-de`, `md-de-einfach`, `md-en`). Alle drei haben dieselben ids in derselben Reihenfolge. Neue Funktionen immer in allen drei Sprachen dokumentieren.

## Google-Bestätigungsdatei
Eine Datei `google….html` im Hauptverzeichnis (Google Search Console) nie löschen, umbenennen oder ändern. Sie gehört nicht in `FILES` in `sw.js`.

## Commit und Push
Vor jedem Commit und vor jedem Push auf die ausdrückliche Freigabe des Nutzers warten. Eine Freigabe gilt nur für den jeweiligen Vorgang.

## Sprache
Antworten immer auf Deutsch.
