/*
 * Dokumentensuche – die Suche (index.html).
 *
 * Woher die Dateien kommen:
 *   - Web:      „Ordner wählen“, „Dateien wählen“ oder Hineinziehen (File-Objekte, nur Lesen im Browser)
 *   - Programm: window.dsNative (Electron/Tauri, siehe assets/native.js) – Pfad eingeben, Ordner-Dialog,
 *               Hineinziehen mit Pfad; zusätzlich „Öffnen“, „Im Ordner zeigen“, „Ordner öffnen“
 *
 * Jede Datei: { path (relativ, mit /), abs (nur Programm), text (null bei Binär- oder zu großen Dateien), bin, big,
 *               size, mtime (Bytes / ms seit 1970, null wenn nicht eingelesen), file (nur Web: File-Objekt), hash (SHA-256, erst bei „Doppelte“) }
 * Jeder Ordner: { path, abs }
 *
 * Ansichten der Ergebnisse: „Dateien“ (Liste bzw. Treffer), „Ordnerübersicht“ (Baum mit Zahlen), „Doppelte“.
 * Alle drei zeigen dieselbe Ergebnismenge (Suchbegriffe, Filter, „Hier suchen“).
 * Nur in den Programmen: Dateien auswählen und „Kopieren nach …“ / „Verschieben nach …“ (mit Rückgängig). Löschen gibt es nicht.
 * Binärdateien (Programme, Bilder, Office, PDF …) erkennt ein Null-Byte am Anfang; bei ihnen zählt nur der Dateiname.
 */
(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const esc = DS.esc;
  const NATIVE = window.dsNative || null;
  const MAX = 50 * 1024 * 1024, SHOW = 30, SNIFF = 8000;
  // Speicherschutz: Höchstmenge an Text (Zeichen), die insgesamt im Arbeitsspeicher gehalten wird. Darüber werden
  // weitere Dateien nur noch mit ihrem Namen aufgenommen – statt dass Browser bzw. Programm abstürzen.
  const TEXT_BUDGET = 400 * 1000 * 1000;
  const META_KEY = 'dokumentensuche-meta', TARGET_KEY = 'dokumentensuche-target';
  const WEB_HASH_MAX = 256 * 1024 * 1024; // im Browser werden größere Dateien bei „Doppelte“ nicht verglichen
  const EXT_KEY = 'dokumentensuche-ext', PATH_KEY = 'dokumentensuche-lastpath', EX_KEY = 'dokumentensuche-exclude', LO_KEY = 'dokumentensuche-listonly', PS_KEY = 'dokumentensuche-pagesize';
  const PAGE_SIZES = [50, 100, 250, 500, 1000];
  // Vorbelegung „Ordner ausschließen“: Papierkörbe und Systemordner (Windows, Linux, NAS) sowie typische Entwicklerordner
  const DEFAULT_EX = '#recycle, @Recycle, @eaDir, @tmp, $RECYCLE.BIN, System Volume Information, .Trash*, lost+found, .git, node_modules';

  /* ---------- Dateitypen ---------- */
  const PRESETS = [
    { id: 'txt', de: 'Nur .txt', en: '.txt only', x: '.txt' },
    { id: 'text', de: 'Textdateien', en: 'Text files', x: '.txt, .md, .csv, .tsv, .log, .ini, .cfg, .conf, .xml, .json, .yaml, .yml, .html, .htm, .srt, .nfo' },
    { id: 'office', de: 'Office und PDF (nur Dateiname)', en: 'Office and PDF (file name only)', x: '.docx, .doc, .xlsx, .xls, .pptx, .ppt, .odt, .ods, .odp, .rtf, .pdf' },
    { id: 'win', de: 'Windows-Programme und -Skripte', en: 'Windows programs and scripts', x: '.exe, .msi, .bat, .cmd, .ps1, .vbs, .reg, .dll, .lnk, .url' },
    { id: 'linux', de: 'Linux-Programme und -Skripte', en: 'Linux programs and scripts', x: '.sh, .bash, .zsh, .fish, .desktop, .service, .timer, .conf, .AppImage, .deb, .rpm, .run, .so, .bashrc, .profile, Makefile' },
    { id: 'code', de: 'Quellcode', en: 'Source code', x: '.js, .ts, .py, .java, .c, .cpp, .h, .cs, .php, .rb, .go, .rs, .css, .sql, .lua, .pl' },
    { id: 'img', de: 'Bilder (nur Dateiname)', en: 'Images (file name only)', x: '.jpg, .jpeg, .png, .gif, .bmp, .webp, .svg, .tif, .tiff, .heic, .ico' },
    { id: 'media', de: 'Audio und Video (nur Dateiname)', en: 'Audio and video (file name only)', x: '.mp3, .wav, .flac, .ogg, .m4a, .mp4, .mkv, .avi, .mov, .webm' },
    { id: 'arch', de: 'Archive (nur Dateiname)', en: 'Archives (file name only)', x: '.zip, .7z, .rar, .tar, .gz, .xz, .bz2, .zst, .iso' },
    { id: 'all', de: 'Alle Dateien', en: 'All files', x: '' },
    { id: 'custom', de: 'Eigene Auswahl', en: 'Custom', x: null }
  ];
  const SUGGEST = [...new Set(PRESETS.filter(p => p.x).flatMap(p => p.x.split(/,\s*/)))].sort((a, b) => a.localeCompare(b));

  function parseTypes(str) {
    const toks = String(str || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean);
    if (!toks.length) return null;
    return toks.map(t => {
      const tl = t.toLowerCase();
      if (/[*?]/.test(t)) { const re = new RegExp('^' + tl.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'); return n => re.test(n); }
      if (tl[0] === '.') return n => n.endsWith(tl);
      return n => n === tl || n.endsWith('.' + tl);
    });
  }
  const baseName = p => p.slice(p.lastIndexOf('/') + 1);
  const typeOk = (path, m) => !m || m.some(f => f(baseName(path).toLowerCase()));
  // Ordner ausschließen: exakter Name (ohne Groß-/Kleinschreibung) oder Muster mit * und ? – gleiche Regeln wie in den Programmen
  const exList = () => String($('ex').value || '').split(/[,;]+/).map(x => x.trim()).filter(Boolean);
  function excluder(list) {
    const res = list.map(x => new RegExp('^' + x.toLowerCase().replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$'));
    return name => res.some(r => r.test(name.toLowerCase()));
  }
  // Liegt die Datei (unterhalb des gewählten Ordners) in einem ausgeschlossenen Ordner?
  const inExcluded = (rel, isEx, skipFirst) => { const segs = rel.split('/'); segs.pop(); return segs.slice(skipFirst ? 1 : 0).some(isEx); };

  /* ---------- Texte ---------- */
  const I = {
    de: {
      title: 'Dokumentensuche', nSettings: 'Einstellungen', nAbout: 'Über',
      lead: 'Durchsuche viele Dateien auf einmal: Ordner wählen, Dateitypen festlegen, Suchbegriffe eingeben. Deine Dateien werden nur hier im Browser gelesen und nirgendwohin hochgeladen.',
      leadApp: 'Durchsuche viele Dateien auf einmal: Ordnerpfad eingeben oder Ordner wählen, Dateitypen festlegen, Suchbegriffe eingeben. Deine Dateien werden nur auf deinem Computer gelesen.',
      qL: 'Suchbegriffe', nqL: 'Ohne diese Begriffe', qH: 'Mehrere Begriffe mit Komma trennen. Genaue Wortgruppen in "Anführungszeichen". Leer lassen, um alle Dateien aufzulisten.',
      pickDir: '📁 Ordner wählen', pickFiles: '📄 Dateien wählen',
      extL: 'Dateitypen', extInL: 'Endungen (frei änderbar)',
      extH: 'Mit Komma trennen, z. B. .txt, .exe, .sh. Auch ganze Dateinamen (Makefile) und Muster (rechnung*.pdf). Leer = alle Dateien. In Programmen, Bildern, Office- und PDF-Dateien wird nur der Dateiname durchsucht.',
      dqL: 'Ordner finden', dfqL: 'Nur in Ordnern mit Namen',
      dqH: '„Ordner finden“ listet alle Ordner, deren Name den Begriff enthält. „Nur in Ordnern mit Namen“ durchsucht nur Dateien in solchen Ordnern (auch in deren Unterordnern).',
      modeL: 'Verknüpfung', modeAnd: 'alle Begriffe in derselben Datei', modeOr: 'mindestens ein Begriff',
      cs: 'Groß-/Kleinschreibung beachten', ww: 'nur ganze Wörter', fn: 'auch im Dateinamen suchen',
      drop: '… oder Ordner und Dateien einfach hierher ziehen', results: 'Ergebnisse', openAll: 'Alle aufklappen', closeAll: 'Alle zuklappen',
      copy: 'Dateiliste kopieren', copied: 'Kopiert ✓', copyFail: 'Kopieren nicht möglich', print: 'Drucken / PDF',
      howH: 'So funktioniert die Dokumentensuche', s1h: 'Ordner wählen', s1p: 'Wähle einen Ordner auf deinem Computer. Alle Unterordner werden mit durchsucht.',
      s2h: 'Begriffe eingeben', s2p: 'Ein oder mehrere Suchbegriffe, wahlweise alle oder mindestens einer. Unerwünschte Begriffe kannst du ausschließen.',
      s3h: 'Treffer ansehen', s3p: 'Jede passende Datei mit Anzahl der Treffer und den Zeilen, in denen die Begriffe stehen.',
      more: 'Mehr dazu, häufige Fragen und Datenschutz findest du unter <a href="about.html">Über</a>.', source: 'Quellcode auf GitHub', lic: 'MIT-Lizenz', info: 'Projektseite und Download', report: 'Fehlerbericht', allProj: 'Alle Projekte von schelter87',
      sample: n => 'Beispieldaten · ' + n + ' Dateien – wähle oben deinen eigenen Ordner.',
      listing: (a, b, el) => 'Schritt 1 von 2 – Ordner werden aufgelistet … ' + a + ' Dateien und ' + b + ' Ordner gefunden (' + el + '). Bei großen Laufwerken oder einem NAS kann das einige Minuten dauern.',
      reading: (a, b, el) => 'Schritt 2 von 2 – Dateien werden gelesen … ' + a + ' von ' + b + ' (' + el + ')',
      waitBrowser: 'Der Browser stellt die Dateien des Ordners zusammen … Bei großen Ordnern kann das eine Weile dauern, bevor es hier weitergeht.',
      cancelledList: 'Abgebrochen. Es wurde nichts Neues geladen – die bisherigen Dateien bleiben durchsuchbar.',
      loaded: o => (o.partial ? '⚠ Abgebrochen – nur ' + num(o.n) + ' von ' + num(o.partial) + ' Dateien gelesen, das Ergebnis ist unvollständig' : num(o.n) + ' Dateien geladen') + ' (' + o.secs + ')' +
        (o.nameOnly - (o.memSkip || 0) > 0 ? ' · davon ' + num(o.nameOnly - (o.memSkip || 0)) + ' nur mit Dateinamen (Programme, Bilder, Office, sehr große Dateien)' : '') +
        (o.ign ? ' · ' + num(o.ign) + ' mit anderem Dateityp ignoriert' : '') +
        (o.exDirs ? ' · ' + num(o.exDirs) + ' Ordner ausgeschlossen' : '') + (o.exFiles ? ' · ' + num(o.exFiles) + ' Dateien in ausgeschlossenen Ordnern übersprungen' : '') +
        (o.truncated ? ' · ⚠ Grenze von 300.000 Dateien und Ordnern erreicht – nicht alles wurde eingelesen. Wähle besser einen Unterordner.' : '') +
        (o.memSkip ? ' · ⚠ Speicherschutz: Bei ' + num(o.memSkip) + ' Dateien wurde nur der Dateiname aufgenommen, weil schon sehr viel Text im Arbeitsspeicher liegt. Wähle einen Unterordner oder grenze die Dateitypen ein, um auch deren Inhalt zu durchsuchen.' : ''),
      cancel: 'Abbrechen',
      exL: 'Ordner ausschließen', exH: 'Ordner mit diesen Namen werden gar nicht erst betreten – das spart bei großen Laufwerken viel Zeit. Mit Komma trennen, Muster mit * möglich. Vorbelegt mit Papierkörben und Systemordnern (Windows, Linux, NAS).',
      exDefault: 'Vorbelegung', reset: '↺ Alle Eingaben zurücksetzen', resetDone: 'Alle Eingaben wurden zurückgesetzt.', undo: 'Rückgängig', undone: 'Eingaben wiederhergestellt.',
      sFiles: 'Dateien gefunden', sHits: 'Treffer', sScanned: 'durchsucht', sList: 'Dateien', sDirs: 'Ordner gefunden',
      enterSample: 'Beispieldaten: probier z. B. <em>Rechnung, Müller</em>, bei „Ordner finden“ <em>Kunden</em> oder als Dateityp <em>.exe</em> – oder wähle deinen eigenen Ordner.',
      noneAnd: 'Keine Datei enthält alle diese Begriffe. Versuch „mindestens ein Begriff“.', none: 'Keine Datei enthält diesen Begriff.', noFiles: 'Keine Dateien im Suchbereich.',
      noDirs: 'Kein Ordner mit diesem Namen.', dirsH: 'Gefundene Ordner', filesH: 'Dateien',
      hitsLines: (h, l) => h + ' Treffer · ' + l + (l === 1 ? ' Zeile' : ' Zeilen'), moreLines: n => '… und ' + n + ' weitere Zeilen',
      cap: (a, n) => 'Angezeigt werden die ersten ' + a + ' von ' + n + '. Grenze die Suche weiter ein.',
      nameOnly: 'Treffer nur im Dateinamen', binOnly: 'Programm/Binärdatei – nur der Dateiname wurde durchsucht', bigOnly: 'Über 50 MB – nur der Dateiname wurde durchsucht', memOnly: 'Speicherschutz – nur der Dateiname wurde durchsucht', mem: 'nur Name (Speicherschutz)',
      bin: 'Binärdatei', big: 'über 50 MB', inDir: n => n === 1 ? '1 Datei' : n + ' Dateien',
      scopeIn: 'Suche nur in:', scopeOff: 'Aufheben', here: 'Hier suchen', openDir: 'Ordner öffnen',
      pathL: 'Ordnerpfad', pathPick: '📁 Durchsuchen …', pathLoad: 'Einlesen', pathH: 'Pfad einfügen (z. B. C:\\Daten, Z:\\ oder \\\\NAS\\Freigabe) und Enter drücken. Ordner können auch hineingezogen werden. Große Laufwerke brauchen beim Einlesen Zeit – der Fortschritt steht bei den Ergebnissen, Abbrechen geht jederzeit.',
      pathPh: 'C:\\Users\\Name\\Dokumente', noDir: 'Nicht gefunden oder kein Zugriff: ', open: 'Öffnen', reveal: 'Im Ordner zeigen', needPath: 'Bitte zuerst einen Ordnerpfad eingeben oder „Durchsuchen …“ wählen.',
      dqPh: 'z. B. Rechnungen', dfqPh: 'z. B. 2024, Kunden',
      listOnly: 'Nur Dateien auflisten (Inhalt nicht lesen)', listOnlyH: 'Schneller, z. B. um alle .txt-Dateien eines Laufwerks aufzulisten. Gesucht wird dann nur in den Dateinamen.',
      loOnly: 'Inhalt nicht gelesen („Nur Dateien auflisten“) – nur der Dateiname wurde durchsucht',
      listed: (n, secs) => num(n) + ' Dateien aufgelistet (' + secs + ') · Inhalt nicht gelesen – „Nur Dateien auflisten“ ist eingeschaltet',
      extras: o => (o.exDirs ? ' · ' + num(o.exDirs) + ' Ordner ausgeschlossen' : '') + (o.truncated ? ' · ⚠ Grenze von 300.000 Dateien und Ordnern erreicht – nicht alles wurde aufgelistet. Wähle besser einen Unterordner.' : ''),
      pgFirst: '« Erste', pgPrev: '‹ Zurück', pgNext: 'Weiter ›', pgLast: 'Letzte »', pgPage: 'Seite', pgOf: 'von', pgSize: 'Pro Seite',
      pgInfo: (a, b, n) => a + '–' + b + ' von ' + n, pgNav: x => 'Seiten: ' + x, pgGo: 'Seite aufrufen',
      withMeta: 'Größe und Änderungsdatum einlesen', withMetaH: 'Für Anzeige, Sortierung und Filter nach Größe und Datum und für schnellere „Doppelte“. Auf einem NAS oder Netzlaufwerk kann das Einlesen damit spürbar länger dauern – dann ausschalten.',
      moreF: 'Weitere Filter: Größe und Änderungsdatum', sizeL: 'Größe', dateL: 'Geändert', from: 'von', to: 'bis', dFrom: 'vom', unit: 'Einheit',
      fNoMeta: 'Größe und Datum wurden nicht eingelesen – diese Filter wirken nicht. Schalte „Größe und Änderungsdatum einlesen“ ein.',
      fActive: n => 'Filter aktiv: ' + num(n) + (n === 1 ? ' Datei passt nicht und wird ausgeblendet.' : ' Dateien passen nicht und werden ausgeblendet.'),
      vFiles: 'Dateien', vTree: 'Ordnerübersicht', vDups: 'Doppelte', view: 'Ansicht', sortL: 'Sortieren',
      sStd: 'Standard', sName: 'Name A–Z', sPath: 'Pfad A–Z', sSizeD: 'Größte zuerst', sSizeA: 'Kleinste zuerst', sNew: 'Neueste zuerst', sOld: 'Älteste zuerst',
      copyTsv: 'Als Tabelle kopieren', copiedN: n => num(n) + ' Zeilen kopiert ✓',
      tsvFiles: ['Pfad', 'Name', 'Ordner', 'Größe (Bytes)', 'Geändert'], tsvDirs: ['Ordner', 'Ebene', 'Unterordner direkt', 'Unterordner gesamt', 'Dateien direkt', 'Dateien gesamt', 'Größe gesamt (Bytes)', 'Leer'],
      tsvDups: ['Gruppe', 'Pfad', 'Größe (Bytes)', 'Geändert'], yes: 'ja',
      // Ordnerübersicht
      tStats: ['Ordner', 'Dateien', 'Ebenen', 'Ordner ohne Dateien', 'Größe'], treeRoot: 'Eingelesene Dateien',
      tInfo: (sd, std, f, tf, size) => (sd || std ? 'Unterordner: ' + num(sd) + (std !== sd ? ' (gesamt ' + num(std) + ')' : '') + ' · ' : '') + 'Dateien: ' + num(f) + (tf !== f ? ' (gesamt ' + num(tf) + ')' : '') + (size ? ' · ' + size : ''),
      tEmpty: 'leer', tNoMatch: 'keine passenden Dateien', tMore: n => 'Weitere ' + num(n) + ' Dateien anzeigen',
      tCopy: 'Ordnerbaum kopieren', tCopyF: 'Baum mit Dateien kopieren', tEmptyH: n => 'Ordner ohne Dateien (' + num(n) + ')',
      tEmptyNote: 'Ordner, in denen gar keine Datei liegt – auch nicht in Unterordnern und auch keine eines anderen Dateityps.',
      tEmptyWeb: 'Hinweis: Mit „Ordner wählen“ sieht der Browser leere Ordner nicht. Zieh den Ordner hinein oder nutze das Programm.',
      tSearchNote: n => 'Die Übersicht zeigt die ' + num(n) + ' gefundenen Dateien. Lösche die Suchbegriffe, um alle Dateien zu sehen.',
      tFiles: n => n === 1 ? '1 Datei' : num(n) + ' Dateien', tDirs: n => n === 1 ? '1 Ordner' : num(n) + ' Ordner', tNone: 'Keine Ordner und Dateien.',
      // Doppelte
      dMode: 'Doppelt heißt', dContent: 'gleicher Inhalt (Prüfsumme)', dName: 'gleicher Dateiname', dNameSize: 'gleicher Name und gleiche Größe',
      dNeed: (n, size) => num(n) + ' Dateien haben die gleiche Größe wie eine andere und müssen gelesen werden' + (size ? ' (' + size + ')' : '') + ', um den Inhalt zu vergleichen.',
      dNeedAll: n => 'Größe und Datum wurden nicht eingelesen – deshalb müssen alle ' + num(n) + ' Dateien gelesen werden. Mit „Größe und Änderungsdatum einlesen“ geht es meist viel schneller.',
      dStart: 'Inhalte vergleichen', dRun: (a, b) => 'Inhalte werden verglichen … ' + num(a) + ' von ' + num(b), dCancel: 'Abbrechen',
      dStats: ['Gruppen', 'doppelte Dateien', 'überzählig'], dNone: 'Keine doppelten Dateien gefunden.',
      dGroup: (n, name, size) => n + ' × ' + name + (size ? ' · je ' + size : ''), dWaste: size => 'überzählig: ' + size,
      dSelect: 'Überzählige auswählen', dSelectH: 'Wählt in jeder Gruppe alle Dateien außer der ersten aus. Danach z. B. „Verschieben nach …“ in einen Ordner zum Durchsehen.',
      dSkip: n => num(n) + ' Dateien konnten nicht gelesen werden und fehlen im Vergleich.', dBig: n => num(n) + ' Dateien über 256 MB vergleicht der Browser nicht (das Programm schon).',
      dEmpty: n => num(n) + ' leere Dateien (0 Bytes) werden nicht verglichen.', dKeep: 'bleibt',
      // Auswahl
      sel: 'Auswählen', selN: (n, size) => n ? (n === 1 ? '1 Datei ausgewählt' : num(n) + ' Dateien ausgewählt') + (size ? ' (' + size + ')' : '') : 'Keine Datei ausgewählt – Kästchen neben den Dateien anklicken.',
      selPage: 'Alle auf dieser Seite', selAll: n => 'Alle ' + num(n) + ' Ergebnisse', selNone: 'Auswahl aufheben', selCopy: 'Kopieren nach …', selMove: 'Verschieben nach …',
      // Kopieren / Verschieben
      xHeadC: n => n === 1 ? '1 Datei kopieren' : num(n) + ' Dateien kopieren', xHeadM: n => n === 1 ? '1 Datei verschieben' : num(n) + ' Dateien verschieben',
      xTarget: 'Zielordner', xPick: '📁 Ordner wählen …', xTargetH: 'Ein Ordner oder ein ganzes Laufwerk (z. B. E:\\ oder ein USB-Stick). Er muss schon existieren; Unterordner darin legt die Dokumentensuche bei Bedarf an.',
      xStruct: 'Ordnerstruktur', xKeep: 'Unterordner mitnehmen', xKeepH: ex => 'z. B. landet ' + ex + ' im Ziel als Zielordner/' + ex,
      xFlat: 'Alle Dateien direkt in den Zielordner', xFlatH: 'Gleich benannte Dateien aus verschiedenen Ordnern werden wie unten eingestellt behandelt.',
      xConf: 'Wenn es im Ziel schon eine Datei mit diesem Namen gibt', xRename: 'Neuen Namen vergeben, z. B. „Bericht (2).txt“', xSkip: 'Überspringen (nichts tun)',
      xReplace: 'Ersetzen – die vorhandene Datei wird überschrieben', xReplaceW: 'Achtung: Vorhandene Dateien im Ziel werden überschrieben. Das lässt sich nicht rückgängig machen.',
      xMoveNote: 'Die Dateien werden an ihrem bisherigen Ort entfernt und liegen danach nur im Zielordner. Direkt danach kannst du das mit „Rückgängig“ zurücknehmen. Gelöscht wird nichts.',
      xCopyNote: 'Die Originale bleiben, wo sie sind. Das Änderungsdatum wird übernommen.',
      xGoC: 'Kopieren', xGoM: 'Verschieben', xClose: 'Schließen', xCancel: 'Abbrechen', xStop: 'Anhalten',
      xNeed: 'Bitte einen Zielordner eingeben oder wählen.', xBadTarget: 'Zielordner nicht gefunden oder kein Zugriff. Er muss schon existieren.',
      xRun: (a, b) => num(a) + ' von ' + num(b) + ' …',
      xDone: (m, o) => (m === 'move' ? num(o.ok) + ' verschoben' : num(o.ok) + ' kopiert') + (o.ren ? ' (davon ' + num(o.ren) + ' umbenannt)' : '') +
        (o.skipped ? ' · ' + num(o.skipped) + ' übersprungen (gab es im Ziel schon)' : '') + (o.same ? ' · ' + num(o.same) + ' unverändert (Ziel = Quelle)' : '') +
        (o.error ? ' · ' + num(o.error) + ' Fehler' : '') + (o.stopped ? ' · ⚠ angehalten, ' + num(o.left) + ' nicht bearbeitet' : '') + '.',
      xErr: { UNKNOWN: 'nicht mehr in der Liste – neu einlesen', BADPATH: 'ungültiger Pfad', exists: 'gibt es im Ziel schon', PermissionDenied: 'kein Zugriff', EACCES: 'kein Zugriff', EPERM: 'kein Zugriff', EBUSY: 'Datei ist geöffnet', NotFound: 'nicht gefunden', ENOENT: 'nicht gefunden', ENOSPC: 'kein Platz mehr', StorageFull: 'kein Platz mehr', EEXIST: 'gibt es schon', AlreadyExists: 'gibt es schon', ENOTDIR: 'im Ziel liegt eine Datei statt eines Ordners', NotADirectory: 'im Ziel liegt eine Datei statt eines Ordners' },
      xStep: { copy: 'beim Kopieren', remove: 'beim Entfernen des Originals – die Kopie wurde wieder entfernt, das Original ist unverändert', mkdir: 'beim Anlegen des Ordners im Ziel', rename: 'beim Verschieben' }, xCode: 'Code',
      xPermHint: 'Tipp bei „kein Zugriff“ unter Windows: Ist die Datei in einem anderen Programm geöffnet? Liegt sie auf dem Desktop oder in „Dokumente“, kann „Überwachter Ordnerzugriff“ (Windows-Sicherheit → Viren- & Bedrohungsschutz → Ransomware-Schutz) das Programm blockieren – dort die Dokumentensuche zulassen. Synchronisiert OneDrive den Ordner, hilft es oft, die Datei vorher „Immer auf diesem Gerät beibehalten“ zu lassen.',
      xLogNote: 'Alles steht auch im Protokoll des Programms (Fehlerbericht → Protokoll öffnen).',
      xOpen: 'Zielordner öffnen', xUndo: 'Rückgängig', xReload: 'Neu einlesen', xReloadH: 'Neue Kopien erscheinen in der Liste erst nach „Neu einlesen“.',
      xUndone: (ok, bad) => num(ok) + ' Dateien zurückverschoben' + (bad ? ' · ' + num(bad) + ' nicht möglich (am alten Ort liegt inzwischen eine Datei oder kein Zugriff)' : '') + '.'
    },
    en: {
      title: 'Document Search', nSettings: 'Settings', nAbout: 'About',
      lead: 'Search many files at once: pick a folder, choose file types, enter your search terms. Your files are only read here in your browser and are never uploaded.',
      leadApp: 'Search many files at once: enter a folder path or choose a folder, pick file types, enter your search terms. Your files are only read on your computer.',
      qL: 'Search terms', nqL: 'Without these terms', qH: 'Separate several terms with commas. Put exact phrases in "quotes". Leave empty to list all files.',
      pickDir: '📁 Choose folder', pickFiles: '📄 Choose files',
      extL: 'File types', extInL: 'Extensions (editable)',
      extH: 'Separate with commas, e.g. .txt, .exe, .sh. Whole file names (Makefile) and patterns (invoice*.pdf) work too. Empty = all files. For programs, images, Office and PDF files only the file name is searched.',
      dqL: 'Find folders', dfqL: 'Only in folders named',
      dqH: '“Find folders” lists all folders whose name contains the term. “Only in folders named” searches only files inside such folders (including their subfolders).',
      modeL: 'Combine', modeAnd: 'all terms in the same file', modeOr: 'at least one term',
      cs: 'Match case', ww: 'Whole words only', fn: 'Also search file names',
      drop: '… or simply drag folders and files here', results: 'Results', openAll: 'Expand all', closeAll: 'Collapse all',
      copy: 'Copy file list', copied: 'Copied ✓', copyFail: 'Copying not possible', print: 'Print / PDF',
      howH: 'How Document Search works', s1h: 'Choose a folder', s1p: 'Pick a folder on your computer. All subfolders are searched too.',
      s2h: 'Enter terms', s2p: 'One or more search terms – all of them or at least one. You can exclude unwanted terms.',
      s3h: 'View matches', s3p: 'Every matching file with the number of matches and the lines that contain your terms.',
      more: 'More details, FAQ and privacy are on the <a href="about.html">About</a> page.', source: 'Source code on GitHub', lic: 'MIT License', info: 'Project page and download', report: 'Error report', allProj: 'All projects by schelter87',
      sample: n => 'Sample data · ' + n + ' files – choose your own folder above.',
      listing: (a, b, el) => 'Step 1 of 2 – listing folders … ' + a + ' files and ' + b + ' folders found (' + el + '). Large drives or a NAS can take several minutes.',
      reading: (a, b, el) => 'Step 2 of 2 – reading files … ' + a + ' of ' + b + ' (' + el + ')',
      waitBrowser: 'The browser is collecting the files of the folder … With large folders this can take a while before anything happens here.',
      cancelledList: 'Cancelled. Nothing new was loaded – the previous files remain searchable.',
      loaded: o => (o.partial ? '⚠ Cancelled – only ' + num(o.n) + ' of ' + num(o.partial) + ' files read, the result is incomplete' : num(o.n) + ' files loaded') + ' (' + o.secs + ')' +
        (o.nameOnly - (o.memSkip || 0) > 0 ? ' · ' + num(o.nameOnly - (o.memSkip || 0)) + ' of them by file name only (programs, images, Office, very large files)' : '') +
        (o.ign ? ' · ' + num(o.ign) + ' with another file type ignored' : '') +
        (o.exDirs ? ' · ' + num(o.exDirs) + ' folders excluded' : '') + (o.exFiles ? ' · ' + num(o.exFiles) + ' files in excluded folders skipped' : '') +
        (o.truncated ? ' · ⚠ Limit of 300,000 files and folders reached – not everything was loaded. Better choose a subfolder.' : '') +
        (o.memSkip ? ' · ⚠ Memory protection: for ' + num(o.memSkip) + ' files only the file name was taken in, because a lot of text is already in memory. Choose a subfolder or narrow the file types to search their contents too.' : ''),
      cancel: 'Cancel',
      exL: 'Exclude folders', exH: 'Folders with these names are not entered at all – this saves a lot of time on large drives. Separate with commas, patterns with * allowed. Pre-filled with recycle bins and system folders (Windows, Linux, NAS).',
      exDefault: 'Default', reset: '↺ Reset all inputs', resetDone: 'All inputs have been reset.', undo: 'Undo', undone: 'Inputs restored.',
      sFiles: 'files found', sHits: 'matches', sScanned: 'searched', sList: 'files', sDirs: 'folders found',
      enterSample: 'Sample data: try e.g. <em>invoice, Smith</em>, <em>Customers</em> in “Find folders” or <em>.exe</em> as file type – or choose your own folder.',
      noneAnd: 'No file contains all of these terms. Try “at least one term”.', none: 'No file contains this term.', noFiles: 'No files in scope.',
      noDirs: 'No folder with this name.', dirsH: 'Folders found', filesH: 'Files',
      hitsLines: (h, l) => h + (h === 1 ? ' match' : ' matches') + ' · ' + l + (l === 1 ? ' line' : ' lines'), moreLines: n => '… and ' + n + ' more lines',
      cap: (a, n) => 'Showing the first ' + a + ' of ' + n + '. Narrow your search.',
      nameOnly: 'Match in file name only', binOnly: 'Program/binary file – only the file name was searched', bigOnly: 'Over 50 MB – only the file name was searched', memOnly: 'Memory protection – only the file name was searched', mem: 'name only (memory protection)',
      bin: 'binary', big: 'over 50 MB', inDir: n => n === 1 ? '1 file' : n + ' files',
      scopeIn: 'Searching only in:', scopeOff: 'Remove', here: 'Search here', openDir: 'Open folder',
      pathL: 'Folder path', pathPick: '📁 Browse …', pathLoad: 'Load', pathH: 'Paste a path (e.g. C:\\Data, Z:\\ or \\\\NAS\\share) and press Enter. You can also drag folders in. Large drives take time to load – progress is shown with the results, you can cancel at any time.',
      pathPh: 'C:\\Users\\Name\\Documents', noDir: 'Not found or not accessible: ', open: 'Open', reveal: 'Show in folder', needPath: 'Please enter a folder path first or choose “Browse …”.',
      dqPh: 'e.g. Invoices', dfqPh: 'e.g. 2024, Customers',
      listOnly: 'Only list files (do not read contents)', listOnlyH: 'Faster, e.g. to list all .txt files on a drive. Only file names are searched then.',
      loOnly: 'Contents not read (“Only list files”) – only the file name was searched',
      listed: (n, secs) => num(n) + ' files listed (' + secs + ') · contents not read – “Only list files” is switched on',
      extras: o => (o.exDirs ? ' · ' + num(o.exDirs) + ' folders excluded' : '') + (o.truncated ? ' · ⚠ Limit of 300,000 files and folders reached – not everything was listed. Better choose a subfolder.' : ''),
      pgFirst: '« First', pgPrev: '‹ Previous', pgNext: 'Next ›', pgLast: 'Last »', pgPage: 'Page', pgOf: 'of', pgSize: 'Per page',
      pgInfo: (a, b, n) => a + '–' + b + ' of ' + n, pgNav: x => 'Pages: ' + x, pgGo: 'Go to page',
      withMeta: 'Read size and modification date', withMetaH: 'For showing, sorting and filtering by size and date, and for faster “Duplicates”. On a NAS or network drive loading can take noticeably longer with it – switch it off then.',
      moreF: 'More filters: size and modification date', sizeL: 'Size', dateL: 'Modified', from: 'from', to: 'to', dFrom: 'from', unit: 'Unit',
      fNoMeta: 'Size and date were not read – these filters have no effect. Switch on “Read size and modification date”.',
      fActive: n => 'Filter active: ' + num(n) + (n === 1 ? ' file does not match and is hidden.' : ' files do not match and are hidden.'),
      vFiles: 'Files', vTree: 'Folder overview', vDups: 'Duplicates', view: 'View', sortL: 'Sort',
      sStd: 'Default', sName: 'Name A–Z', sPath: 'Path A–Z', sSizeD: 'Largest first', sSizeA: 'Smallest first', sNew: 'Newest first', sOld: 'Oldest first',
      copyTsv: 'Copy as table', copiedN: n => num(n) + ' rows copied ✓',
      tsvFiles: ['Path', 'Name', 'Folder', 'Size (bytes)', 'Modified'], tsvDirs: ['Folder', 'Level', 'Subfolders direct', 'Subfolders total', 'Files direct', 'Files total', 'Total size (bytes)', 'Empty'],
      tsvDups: ['Group', 'Path', 'Size (bytes)', 'Modified'], yes: 'yes',
      tStats: ['folders', 'files', 'levels', 'folders without files', 'size'], treeRoot: 'Loaded files',
      tInfo: (sd, std, f, tf, size) => (sd || std ? 'Subfolders: ' + num(sd) + (std !== sd ? ' (' + num(std) + ' in total)' : '') + ' · ' : '') + 'Files: ' + num(f) + (tf !== f ? ' (' + num(tf) + ' in total)' : '') + (size ? ' · ' + size : ''),
      tEmpty: 'empty', tNoMatch: 'no matching files', tMore: n => 'Show ' + num(n) + ' more files',
      tCopy: 'Copy folder tree', tCopyF: 'Copy tree with files', tEmptyH: n => 'Folders without files (' + num(n) + ')',
      tEmptyNote: 'Folders that contain no file at all – not in subfolders either, and none of another file type.',
      tEmptyWeb: 'Note: with “Choose folder” the browser does not see empty folders. Drag the folder in or use the program.',
      tSearchNote: n => 'The overview shows the ' + num(n) + ' files found. Clear the search terms to see all files.',
      tFiles: n => n === 1 ? '1 file' : num(n) + ' files', tDirs: n => n === 1 ? '1 folder' : num(n) + ' folders', tNone: 'No folders and files.',
      dMode: 'Duplicate means', dContent: 'same content (checksum)', dName: 'same file name', dNameSize: 'same name and same size',
      dNeed: (n, size) => num(n) + ' files have the same size as another one and must be read' + (size ? ' (' + size + ')' : '') + ' to compare their contents.',
      dNeedAll: n => 'Size and date were not read – so all ' + num(n) + ' files must be read. With “Read size and modification date” this is usually much faster.',
      dStart: 'Compare contents', dRun: (a, b) => 'Comparing contents … ' + num(a) + ' of ' + num(b), dCancel: 'Cancel',
      dStats: ['groups', 'duplicate files', 'surplus'], dNone: 'No duplicate files found.',
      dGroup: (n, name, size) => n + ' × ' + name + (size ? ' · ' + size + ' each' : ''), dWaste: size => 'surplus: ' + size,
      dSelect: 'Select surplus copies', dSelectH: 'Selects all files except the first in every group. Then e.g. “Move to …” into a folder for review.',
      dSkip: n => num(n) + ' files could not be read and are missing from the comparison.', dBig: n => num(n) + ' files over 256 MB are not compared by the browser (the program does).',
      dEmpty: n => num(n) + ' empty files (0 bytes) are not compared.', dKeep: 'stays',
      sel: 'Select', selN: (n, size) => n ? (n === 1 ? '1 file selected' : num(n) + ' files selected') + (size ? ' (' + size + ')' : '') : 'No file selected – tick the boxes next to the files.',
      selPage: 'All on this page', selAll: n => 'All ' + num(n) + ' results', selNone: 'Clear selection', selCopy: 'Copy to …', selMove: 'Move to …',
      xHeadC: n => n === 1 ? 'Copy 1 file' : 'Copy ' + num(n) + ' files', xHeadM: n => n === 1 ? 'Move 1 file' : 'Move ' + num(n) + ' files',
      xTarget: 'Target folder', xPick: '📁 Choose folder …', xTargetH: 'A folder or a whole drive (e.g. E:\\ or a USB stick). It must already exist; Document Search creates subfolders inside it if needed.',
      xStruct: 'Folder structure', xKeep: 'Keep subfolders', xKeepH: ex => 'e.g. ' + ex + ' ends up as target folder/' + ex,
      xFlat: 'Put all files directly into the target folder', xFlatH: 'Files with the same name from different folders are handled as set below.',
      xConf: 'If a file with this name already exists in the target', xRename: 'Give it a new name, e.g. “Report (2).txt”', xSkip: 'Skip (do nothing)',
      xReplace: 'Replace – the existing file is overwritten', xReplaceW: 'Caution: existing files in the target will be overwritten. This cannot be undone.',
      xMoveNote: 'The files are removed from their current place and afterwards only exist in the target folder. Right afterwards you can take this back with “Undo”. Nothing is deleted.',
      xCopyNote: 'The originals stay where they are. The modification date is kept.',
      xGoC: 'Copy', xGoM: 'Move', xClose: 'Close', xCancel: 'Cancel', xStop: 'Stop',
      xNeed: 'Please enter or choose a target folder.', xBadTarget: 'Target folder not found or not accessible. It must already exist.',
      xRun: (a, b) => num(a) + ' of ' + num(b) + ' …',
      xDone: (m, o) => (m === 'move' ? num(o.ok) + ' moved' : num(o.ok) + ' copied') + (o.ren ? ' (' + num(o.ren) + ' renamed)' : '') +
        (o.skipped ? ' · ' + num(o.skipped) + ' skipped (already in the target)' : '') + (o.same ? ' · ' + num(o.same) + ' unchanged (target = source)' : '') +
        (o.error ? ' · ' + num(o.error) + ' errors' : '') + (o.stopped ? ' · ⚠ stopped, ' + num(o.left) + ' not processed' : '') + '.',
      xErr: { UNKNOWN: 'no longer in the list – load again', BADPATH: 'invalid path', exists: 'already in the target', PermissionDenied: 'no access', EACCES: 'no access', EPERM: 'no access', EBUSY: 'file is open', NotFound: 'not found', ENOENT: 'not found', ENOSPC: 'no space left', StorageFull: 'no space left', EEXIST: 'already exists', AlreadyExists: 'already exists', ENOTDIR: 'a file is in the way of a folder in the target', NotADirectory: 'a file is in the way of a folder in the target' },
      xStep: { copy: 'while copying', remove: 'while removing the original – the copy was removed again, the original is unchanged', mkdir: 'while creating the folder in the target', rename: 'while moving' }, xCode: 'code',
      xPermHint: 'Tip for “no access” on Windows: is the file open in another program? If it is on the Desktop or in “Documents”, “Controlled folder access” (Windows Security → Virus & threat protection → Ransomware protection) may block the program – allow Document Search there. If OneDrive syncs the folder, it often helps to set the file to “Always keep on this device” first.',
      xLogNote: 'Everything is also written to the program’s log (Error report → Open log).',
      xOpen: 'Open target folder', xUndo: 'Undo', xReload: 'Load again', xReloadH: 'New copies only show up in the list after “Load again”.',
      xUndone: (ok, bad) => num(ok) + ' files moved back' + (bad ? ' · ' + num(bad) + ' not possible (a file is now at the old place, or no access)' : '') + '.'
    }
  };
  const SAMPLES = {
    de: [
      ['Beispiel/Notizen/2024-03-Besprechung.txt', 'Besprechung mit Max Müller am 12.03.2024\nThema: offene Rechnung Nr. 4711\nMax Müller sagt, die Rechnung wird bis Ende April bezahlt.\nNächster Termin: 02.05.2024'],
      ['Beispiel/Notizen/Einkauf.txt', 'Druckerpapier\nToner schwarz\nRechnung an Buchhaltung weiterleiten'],
      ['Beispiel/Kunden/Mueller.txt', 'Kunde: Max Müller\nAdresse: Hauptstraße 5, 10115 Berlin\nVertrag seit 2019\nLetzte Rechnung: 2024, bezahlt'],
      ['Beispiel/Kunden/Rechnungen 2024/Rechnung-4711.txt', 'Rechnung Nr. 4711\nKunde: Max Müller\nBetrag: 240,00 EUR'],
      ['Beispiel/Archiv/Rechnung-4711 Kopie.txt', 'Rechnung Nr. 4711\nKunde: Max Müller\nBetrag: 240,00 EUR'],
      ['Beispiel/Archiv/Entwurf-Rechnung.txt', 'Entwurf – Rechnung an Müller, nicht verschickt'],
      ['Beispiel/Archiv/alt.txt', 'Protokoll 2018\nKeine besonderen Vorkommnisse.'],
      ['Beispiel/Programme/setup.exe', null], ['Beispiel/Programme/start.bat', '@echo off\necho Rechnungsprogramm wird gestartet\nstart rechnung.exe'],
      ['Beispiel/Programme/backup.sh', '#!/bin/sh\n# Sichert den Ordner Kunden\ntar -czf kunden.tar.gz Kunden/']
    ],
    en: [
      ['Sample/Notes/2024-03-meeting.txt', 'Meeting with John Smith on 12 March 2024\nTopic: open invoice no. 4711\nJohn Smith says the invoice will be paid by the end of April.\nNext appointment: 2 May 2024'],
      ['Sample/Notes/shopping.txt', 'Printer paper\nBlack toner\nForward invoice to accounting'],
      ['Sample/Customers/Smith.txt', 'Customer: John Smith\nAddress: 5 High Street, London\nContract since 2019\nLast invoice: 2024, paid'],
      ['Sample/Customers/Invoices 2024/invoice-4711.txt', 'Invoice no. 4711\nCustomer: John Smith\nAmount: 240.00 GBP'],
      ['Sample/Archive/invoice-4711 copy.txt', 'Invoice no. 4711\nCustomer: John Smith\nAmount: 240.00 GBP'],
      ['Sample/Archive/draft-invoice.txt', 'Draft – invoice to Smith, not sent'],
      ['Sample/Archive/old.txt', 'Minutes 2018\nNothing to report.'],
      ['Sample/Programs/setup.exe', null], ['Sample/Programs/start.bat', '@echo off\necho Starting invoice program\nstart invoice.exe'],
      ['Sample/Programs/backup.sh', '#!/bin/sh\n# Backs up the Customers folder\ntar -czf customers.tar.gz Customers/']
    ]
  };

  /* ---------- Zustand ---------- */
  let L = DS.lang() === 'en' ? 'en' : 'de';
  const t = () => I[L];
  let all = [], allDirs = [], sample = true, source = null, scope = '', lastFound = [], lastList = [], loadedMsg = '', timer = 0;
  let job = null, prog = null, progTimer = 0, undoSnap = null;
  // Ansicht, Sortierung, Ergebnismenge; refs/drefs: Datei-/Ordner-Objekte zu den Knöpfen und Kästchen der aktuellen Anzeige
  let view = 'files', refs = [], drefs = [], resultDocs = [], filled = new Set(), dirAbs = new Map(), rootAbs = null, pageG = 1;
  // Auswahl (nur Programme): abs → Datei
  const sel = new Map();
  let dupMode = 'content', hashing = null, lastTree = null, lastDups = null;
  // Seiten zum Blättern (Dateien und Ordner getrennt) und Einträge pro Seite
  let pageF = 1, pageD = 1, PS = 100;
  try { const v = +localStorage.getItem(PS_KEY); if (PAGE_SIZES.includes(v)) PS = v; } catch (e) {}

  // Alle Ordner, in denen (auch tiefer) mindestens eine Datei liegt – egal welcher Dateityp. Für „Ordner ohne Dateien“.
  function setFilled(paths) { filled = new Set(); for (const p of paths) { let i = p.lastIndexOf('/'); while (i > 0) { const d = p.slice(0, i); if (filled.has(d)) break; filled.add(d); i = d.lastIndexOf('/'); } } }
  const dirsOf = paths => { const s = new Set(); for (const p of paths) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) s.add(parts.slice(0, i).join('/')); } return [...s].map(path => ({ path })); };
  function loadSample() {
    const m = parseTypes($('extIn').value), list = SAMPLES[L];
    const isEx = excluder(exList());
    const lo = $('listOnly').checked;
    // Beispiel: Größe = Textlänge, Datum fest (damit Sortierung und Filter etwas zeigen)
    all = list.filter(([p]) => typeOk(p, m) && !inExcluded(p, isEx, true)).map(([path, text], i) => ({ path, text: lo ? null : text, bin: !lo && text === null, big: false, lo,
      size: text === null ? 245760 : new TextEncoder().encode(text).length, mtime: Date.UTC(2018 + i % 7, (i * 5) % 12, 1 + i * 3, 9 + i, 15), sample: true })).sort(byPath);
    allDirs = dirsOf(list.map(x => x[0])); setFilled(list.map(x => x[0])); rootAbs = null; dirAbs = new Map(); sel.clear();
    $('src').textContent = t().sample(all.length);
  }

  /* ---------- Einlesen: Web ---------- */
  function decode(buf) {
    const b = new Uint8Array(buf);
    if (b[0] === 0xFF && b[1] === 0xFE) return new TextDecoder('utf-16le').decode(buf);
    if (b[0] === 0xFE && b[1] === 0xFF) return new TextDecoder('utf-16be').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
  }
  function isBinary(head) {
    if ((head[0] === 0xFF && head[1] === 0xFE) || (head[0] === 0xFE && head[1] === 0xFF)) return false;
    return head.includes(0);
  }
  const tick = () => new Promise(r => setTimeout(r));
  const num = n => Number(n).toLocaleString(L === 'en' ? 'en-GB' : 'de-DE');
  const clock = ms => { const sec = Math.floor(ms / 1000); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); };

  /* ---------- Laufende Aufgabe: Fortschritt, Zeit, Abbrechen ---------- */
  // Jede Einlese-Aktion ist ein „job“. Ein neuer job ersetzt den alten (der hört still auf);
  // „Abbrechen“ setzt job.user = true: beim Auflisten bleibt alles beim Alten, beim Lesen wird das bisher Gelesene behalten.
  function startJob() {
    if (job) job.cancel = true;
    job = { cancel: false, user: false, t0: Date.now() };
    prog = { phase: 'list', a: 0, b: 0, frac: 0 };
    $('busy').hidden = false; $('cancel').disabled = false; $('out').classList.add('stale'); $('stat').classList.add('stale'); renderProg();
    // Fortschritt sichtbar machen, falls die Ergebnisse gerade nicht im Bild sind
    const r = $('busy').getBoundingClientRect();
    if (r.top < 0 || r.bottom > window.innerHeight) $('resH').scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    clearInterval(progTimer); progTimer = setInterval(renderProg, 1000);
    DS.jobMark({ kind: NATIVE ? 'native' : 'web', phase: 'list', a: '0', b: '0', el: '0:00' });
    return job;
  }
  function endJob(j) {
    if (j !== job) return;
    clearInterval(progTimer); progTimer = 0; prog = null; $('busy').hidden = true; $('out').classList.remove('stale'); $('stat').classList.remove('stale');
    DS.jobClear();
  }
  // Vor dem Lesen die alten Daten freigeben, damit nicht alte und neue Texte gleichzeitig im Speicher liegen
  function freeOld() { all = []; lastFound = []; lastList = []; }
  function renderProg() {
    if (!prog || !job) return;
    const s = t(), el = clock(Date.now() - job.t0), bar = $('busy').querySelector('.bar');
    if (prog.phase === 'list') { bar.classList.add('ind'); $('src').textContent = s.listing(num(prog.a), num(prog.b), el); }
    else if (prog.phase === 'wait') { bar.classList.add('ind'); $('src').textContent = s.waitBrowser; }
    else { bar.classList.remove('ind'); bar.firstElementChild.style.width = Math.round(prog.frac * 100) + '%'; $('src').textContent = s.reading(num(prog.a), num(prog.b), el); }
    if (prog.phase !== 'wait') DS.jobMark({ kind: NATIVE ? 'native' : 'web', phase: prog.phase, a: num(prog.a), b: num(prog.b), el });
  }
  function cancelJob() {
    if (!job) return;
    job.cancel = true; job.user = true; $('cancel').disabled = true;
    if (NATIVE && NATIVE.cancel) NATIVE.cancel();
  }
  // Dateien und Ordner nach Pfad sortieren (Zahlen natürlich: Ordner2 vor Ordner10), damit die Liste beim Blättern geordnet ist
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  const byPath = (x, y) => collator.compare(x.path, y.path);
  function finish(j, res, info) {
    res.sort(byPath); allDirs.sort(byPath);
    all = res; sample = false; scope = ''; sel.clear(); hashing = null;
    dirAbs = new Map(allDirs.filter(d => d.abs).map(d => [d.path, d.abs]));
    const secs = clock(Date.now() - j.t0);
    loadedMsg = info.listOnly ? t().listed(res.length, secs) + t().extras(info) : t().loaded(Object.assign({ n: res.length, secs }, info));
    endJob(j); $('src').textContent = loadedMsg; run();
  }
  function cancelledBeforeRead(j) { endJob(j); loadedMsg = t().cancelledList; $('src').textContent = loadedMsg; }

  /* ---------- Einlesen: Web ---------- */
  async function loadWeb(files, extraDirs, j) {
    j = j || startJob();
    source = { kind: 'web', files, extraDirs: extraDirs || [] };
    const rel = f => f._path || f.webkitRelativePath || f.name;
    const isEx = excluder(exList()), m = parseTypes($('extIn').value);
    // Bei „Ordner wählen“ beginnt der Pfad mit dem Namen des gewählten Ordners – der selbst wird nie ausgeschlossen
    const kept = files.filter(f => !inExcluded(rel(f), isEx, !!(f.webkitRelativePath || f._path)));
    const want = kept.filter(f => typeOk(rel(f), m));
    rootAbs = null; setFilled(kept.map(rel));
    if ($('listOnly').checked) {
      // Nur auflisten: keinen Inhalt lesen
      freeOld();
      allDirs = dirsOf(kept.map(rel).concat((extraDirs || []).map(x => x + '/x')));
      finish(j, want.map(f => ({ path: rel(f), text: null, bin: false, big: false, mem: false, lo: true, size: f.size, mtime: f.lastModified || null, file: f })), { listOnly: true, exDirs: j.exDirs || 0 });
      return;
    }
    prog = { phase: 'read', a: 0, b: want.length, frac: 0 }; renderProg(); freeOld();
    const res = []; let nameOnly = 0, used = 0, memSkip = 0;
    for (const f of want) {
      if (j.cancel) break;
      const d = { path: rel(f), text: null, bin: false, big: false, mem: false, size: f.size, mtime: f.lastModified || null, file: f };
      try {
        const head = new Uint8Array(await f.slice(0, SNIFF).arrayBuffer());
        if (isBinary(head)) d.bin = true;
        else if (f.size > MAX) d.big = true;
        else if (used + f.size > TEXT_BUDGET) { d.mem = true; memSkip++; }
        else { d.text = decode(await f.arrayBuffer()); used += d.text.length; }
      } catch (e) { d.bin = true; }
      if (d.text === null) nameOnly++;
      res.push(d);
      if (res.length % 25 === 0 || res.length === want.length) { prog.a = res.length; prog.frac = res.length / Math.max(1, want.length); renderProg(); await tick(); }
    }
    if (j.cancel && !j.user) return;
    allDirs = dirsOf(kept.map(rel).concat((extraDirs || []).map(x => x + '/x')));
    finish(j, res, { nameOnly, memSkip, ign: kept.length - want.length, exFiles: files.length - kept.length, exDirs: j.exDirs || 0, partial: j.cancel ? want.length : 0 });
  }

  /* ---------- Einlesen: Programm (Electron/Tauri) ---------- */
  async function loadNative(paths) {
    const j = startJob();
    source = { kind: 'native', paths };
    let r;
    try { r = await NATIVE.listPaths(paths, exList(), withMeta()); }
    catch (e) { if (j === job) { endJob(j); $('src').textContent = t().noDir + paths.join(', '); } return; }
    if (j.cancel && !j.user) return;
    if (r.cancelled || j.cancel) { cancelledBeforeRead(j); return; }
    if (r.error) { endJob(j); $('src').textContent = t().noDir + paths.join(', '); return; }
    if (r.rootDir) { $('pathIn').value = r.rootDir; try { localStorage.setItem(PATH_KEY, r.rootDir); } catch (e) {} }
    const m = parseTypes($('extIn').value), want = r.files.filter(f => typeOk(f.rel, m));
    rootAbs = r.rootDir || null; setFilled(r.files.map(f => f.rel));
    const mt = f => ({ size: f.size ?? null, mtime: f.mtime ?? null });
    if ($('listOnly').checked) {
      // Nur auflisten: keinen Inhalt lesen
      freeOld();
      allDirs = r.dirs.map(d => ({ path: d.rel, abs: d.abs }));
      finish(j, want.map(f => Object.assign({ path: f.rel, abs: f.abs, text: null, bin: false, big: false, mem: false, lo: true }, mt(f))), { listOnly: true, exDirs: r.excluded || 0, truncated: !!r.truncated });
      return;
    }
    prog = { phase: 'read', a: 0, b: want.length, frac: 0 }; renderProg(); freeOld();
    const res = []; let nameOnly = 0, used = 0, memSkip = 0, i = 0;
    try {
      // Das Programm liefert pro Aufruf höchstens etwa 64 MB Text und dann ggf. weniger Dateien als angefragt;
      // es geht dann mit der nächsten Datei weiter. Ist die Höchstmenge erreicht, nur noch Dateinamen aufnehmen.
      while (i < want.length && !j.cancel) {
        if (used >= TEXT_BUDGET) {
          for (; i < want.length; i++) { const f = want[i]; res.push(Object.assign({ path: f.rel, abs: f.abs, text: null, bin: false, big: false, mem: true }, mt(f))); nameOnly++; memSkip++; }
          break;
        }
        const part = want.slice(i, i + 50), cont = await NATIVE.readFiles(part.map(f => f.abs), MAX);
        if (j.cancel && !j.user) return;
        const n = Math.max(1, Math.min(part.length, (cont && cont.length) || 0));
        for (let k = 0; k < n; k++) {
          const f = part[k], c = (cont && cont[k]) || {};
          const d = Object.assign({ path: f.rel, abs: f.abs, text: c.text ?? null, bin: !!c.bin, big: !!c.big, mem: false }, mt(f));
          if (d.text === null) nameOnly++; else used += d.text.length;
          res.push(d);
        }
        i += n;
        prog.a = res.length; prog.frac = res.length / Math.max(1, want.length); renderProg();
      }
    } catch (e) { DS.addLog('error', 'readFiles: ' + (e && e.message || e), e && e.stack); }
    if (j.cancel && !j.user) return;
    allDirs = r.dirs.map(d => ({ path: d.rel, abs: d.abs }));
    finish(j, res, { nameOnly, memSkip, ign: r.files.length - want.length, exDirs: r.excluded || 0, truncated: !!r.truncated, partial: j.cancel ? want.length : 0 });
  }
  function reload() {
    if (!source) { loadSample(); run(); }
    else if (source.kind === 'web') loadWeb(source.files, source.extraDirs);
    else loadNative(source.paths);
  }

  /* ---------- Suche ---------- */
  function terms(q) { const out = [], re = /"([^"]+)"|([^,;]+)/g; let m; while ((m = re.exec(q))) { const x = (m[1] ?? m[2]).trim(); if (x) out.push(x); } return [...new Set(out)]; }
  const reEsc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const lc = s => s.toLocaleLowerCase();
  const hlPlain = (str, toks) => {
    if (!toks.length) return esc(str);
    const re = new RegExp(toks.map(reEsc).join('|'), 'giu'); let o = '', p = 0, m;
    while ((m = re.exec(str))) { if (!m[0].length) { re.lastIndex++; continue; } o += esc(str.slice(p, m.index)) + '<mark>' + esc(m[0]) + '</mark>'; p = m.index + m[0].length; }
    return o + esc(str.slice(p));
  };

  /* ---------- Seiten zum Blättern ---------- */
  function pageSlice(n, page) {
    const pages = Math.max(1, Math.ceil(n / PS)), p = Math.min(Math.max(1, page), pages);
    return { page: p, pages, a: (p - 1) * PS, b: Math.min(n, p * PS) };
  }
  // sec: 'f' (Dateien) oder 'd' (Ordner). Erscheint nur, wenn es mehr als eine Seite gibt.
  function pager(sec, pg, n) {
    const s = t();
    if (n <= PAGE_SIZES[0] && pg.pages === 1) return '';
    const btn = (p, label, dis) => '<button type="button" class="btn" data-act="page" data-sec="' + sec + '" data-p="' + p + '"' + (dis ? ' disabled' : '') + '>' + esc(label) + '</button>';
    return '<nav class="pager no-print" aria-label="' + esc(s.pgNav(sec === 'd' ? s.dirsH : sec === 'g' ? s.vDups : s.filesH)) + '">' +
      (pg.pages > 1 ? btn(1, s.pgFirst, pg.page === 1) + btn(pg.page - 1, s.pgPrev, pg.page === 1) +
        '<label class="pgnum">' + esc(s.pgPage) + ' <input type="number" class="pgin" data-sec="' + sec + '" min="1" max="' + pg.pages + '" value="' + pg.page + '" aria-label="' + esc(s.pgGo) + '"> ' + esc(s.pgOf) + ' ' + num(pg.pages) + '</label>' +
        btn(pg.page + 1, s.pgNext, pg.page === pg.pages) + btn(pg.pages, s.pgLast, pg.page === pg.pages) : '') +
      '<span class="pginfo">' + esc(s.pgInfo(num(pg.a + 1), num(pg.b), num(n))) + '</span>' +
      '<label class="pgsize">' + esc(s.pgSize) + ' <select class="pgsel">' + PAGE_SIZES.map(v => '<option' + (v === PS ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label></nav>';
  }
  function goPage(sec, p) {
    if (sec === 'd') pageD = p; else if (sec === 'g') pageG = p; else pageF = p;
    run(true);
    const h = $(sec === 'd' ? 'secDirs' : 'secFiles') || $('resH');
    h.scrollIntoView({ block: 'start' });
  }

  /* ---------- Größe, Datum, Filter, Sortierung ---------- */
  const loc = () => L === 'en' ? 'en-GB' : 'de-DE';
  function fmtSize(n) {
    if (n == null) return '';
    const u = ['B', 'KB', 'MB', 'GB', 'TB']; let i = 0, x = n;
    while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
    return (i ? x.toLocaleString(loc(), { maximumFractionDigits: x < 10 ? 1 : 0 }) : num(x)) + ' ' + u[i];
  }
  const fmtDate = ms => ms == null ? '' : new Date(ms).toLocaleString(loc(), { dateStyle: 'short', timeStyle: 'short' });
  const two = n => String(n).padStart(2, '0');
  const isoDate = ms => { if (ms == null) return ''; const d = new Date(ms); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()); };
  const metaHtml = d => { const x = [d.size != null ? fmtSize(d.size) : '', d.mtime != null ? fmtDate(d.mtime) : ''].filter(Boolean).join(' · '); return x ? '<span class="meta">' + esc(x) + '</span>' : ''; };
  const withMeta = () => !!NATIVE && $('withMeta').checked;
  function filters() {
    const u = { KB: 1024, MB: 1048576, GB: 1073741824 }[$('sizeUnit').value] || 1048576;
    const v = id => { const x = $(id).value.trim().replace(',', '.'); return x === '' || isNaN(+x) ? null : +x * u; };
    const df = $('dateFrom').value, dt = $('dateTo').value;
    const f = { smin: v('sizeMin'), smax: v('sizeMax'), dfrom: df ? new Date(df + 'T00:00:00').getTime() : null, dto: dt ? new Date(dt + 'T23:59:59.999').getTime() : null };
    f.size = f.smin != null || f.smax != null; f.date = f.dfrom != null || f.dto != null; f.on = f.size || f.date;
    return f;
  }
  const SORTS = {
    name: (a, b) => collator.compare(baseName(a.path), baseName(b.path)) || byPath(a, b), path: byPath,
    sizeD: (a, b) => (b.size ?? -1) - (a.size ?? -1) || byPath(a, b), sizeA: (a, b) => (a.size ?? 1e18) - (b.size ?? 1e18) || byPath(a, b),
    new: (a, b) => (b.mtime ?? -1e15) - (a.mtime ?? -1e15) || byPath(a, b), old: (a, b) => (a.mtime ?? 1e15) - (b.mtime ?? 1e15) || byPath(a, b)
  };
  const ref = d => refs.push(d) - 1;
  const dref = d => drefs.push(d) - 1;
  const canSel = d => !!(NATIVE && d.abs);
  const selBox = d => canSel(d) ? '<input type="checkbox" class="sel" data-r="' + ref(d) + '"' + (sel.has(d.abs) ? ' checked' : '') + ' aria-label="' + esc(t().sel + ': ' + baseName(d.path)) + '">' : '';
  const nativeBtns = (d, cls) => NATIVE && d.abs ? '<div class="' + (cls || 'fact') + '"><button type="button" class="btn" data-act="open" data-r="' + ref(d) + '">' + esc(t().open) + '</button><button type="button" class="btn" data-act="reveal" data-r="' + ref(d) + '">' + esc(t().reveal) + '</button></div>' : '';
  const badges = d => { const s = t(); return (d.bin ? ' <span class="badge">' + esc(s.bin) + '</span>' : '') + (d.big ? ' <span class="badge">' + esc(s.big) + '</span>' : '') + (d.mem ? ' <span class="badge">' + esc(s.mem) + '</span>' : ''); };
  const statHtml = (pairs) => pairs.filter(Boolean).map(([n, l]) => '<span><b>' + esc(n) + '</b>' + esc(l) + '</span>').join('');

  function run(keep) {
    if (!keep) { pageF = 1; pageD = 1; pageG = 1; }
    refs = []; drefs = [];
    const s = t(), T = terms($('q').value), N = terms($('nq').value), D = terms($('dq').value), DF = terms($('dfq').value);
    const cs = $('cs').checked, ww = $('ww').checked, and = $('mode').value === 'and', inName = $('fn').checked;
    const fl = (cs ? 'g' : 'gi') + 'u', b = ww ? '(?<![\\p{L}\\p{N}_])' : '', e = ww ? '(?![\\p{L}\\p{N}_])' : '';
    const mk = x => new RegExp(b + reEsc(x) + e, fl);
    const inScope = p => !scope || p.startsWith(scope + '/');
    const dirMatch = (p, toks) => { const segs = p.split('/'); segs.pop(); return segs.some(sg => toks.some(k => lc(sg).includes(lc(k)))); };
    let docs = all.filter(d => inScope(d.path));
    if (DF.length) docs = docs.filter(d => dirMatch(d.path, DF));

    // Bereich (Hier suchen)
    $('scope').hidden = !scope;
    if (scope) $('scope').innerHTML = '<span>' + esc(s.scopeIn) + '</span> <b>' + esc(scope) + '</b> <button type="button" class="btn" data-act="unscope">' + esc(s.scopeOff) + '</button>';

    // Begriffe ausschließen
    const neg = N.map(mk), test = (r, str) => { r.lastIndex = 0; return r.test(str); };
    docs = docs.filter(d => !neg.some(r => (d.text !== null && test(r, d.text)) || ((inName || d.text === null) && test(r, baseName(d.path)))));
    // Größe und Datum (nur Dateien, bei denen sie bekannt sind)
    const F = filters();
    let note = '';
    if (F.on) {
      const before = docs.length;
      const known = docs.some(d => (!F.size || d.size != null) && (!F.date || d.mtime != null));
      docs = docs.filter(d => !(F.size && d.size != null && ((F.smin != null && d.size < F.smin) || (F.smax != null && d.size > F.smax))) &&
        !(F.date && d.mtime != null && ((F.dfrom != null && d.mtime < F.dfrom) || (F.dto != null && d.mtime > F.dto))));
      note = known ? s.fActive(before - docs.length) : s.fNoMeta;
      if (!$('moreF').open) $('moreF').open = true;
    }
    $('filterNote').textContent = note;

    // Ansicht
    document.querySelectorAll('.vbtn').forEach(x => x.setAttribute('aria-pressed', String(x.dataset.view === view)));
    $('sortRow').hidden = view !== 'files';
    $('copy').hidden = view === 'tree';

    // Treffer
    let found, total = 0, any = null;
    if (T.length) {
      const res = T.map(mk);
      any = new RegExp(T.map(x => b + reEsc(x) + e).join('|'), fl);
      found = [];
      for (const d of docs) {
        const name = baseName(d.path), nameAlso = inName || d.text === null;
        const counts = res.map(r => (d.text !== null ? (d.text.match(r) || []).length : 0) + (nameAlso ? (name.match(r) || []).length : 0));
        if (!(and ? counts.every(c => c > 0) : counts.some(c => c > 0))) continue;
        const sum = counts.reduce((a, c) => a + c, 0); total += sum;
        found.push({ d, counts, sum });
      }
    } else found = docs.map(d => ({ d }));
    const srt = $('sort').value;
    if (SORTS[srt]) found.sort((x, y) => SORTS[srt](x.d, y.d));
    else if (T.length) found.sort((a, c) => c.counts.filter(Boolean).length - a.counts.filter(Boolean).length || c.sum - a.sum || collator.compare(a.d.path, c.d.path));
    resultDocs = found.map(f => f.d);
    lastFound = found; lastList = resultDocs.map(d => d.abs || d.path);
    updSelBar();

    if (view === 'tree') { renderTree(T.length > 0, inScope); return; }
    if (view === 'dups') { renderDups(); return; }

    let html = '', stat = [];
    // Ordner finden
    if (D.length) {
      const fd = allDirs.filter(d => inScope(d.path) && D.some(k => lc(baseName(d.path)).includes(lc(k))));
      const pd = pageSlice(fd.length, pageD); pageD = pd.page;
      stat.push([num(fd.length), s.sDirs]);
      html += '<h3 class="sec-h" id="secDirs">' + esc(s.dirsH) + '</h3>';
      if (!fd.length) html += '<div class="empty">' + esc(s.noDirs) + '</div>';
      else html += '<ul class="dirs">' + fd.slice(pd.a, pd.b).map(d => { const k = dref(d);
        const n = all.filter(x => x.path.startsWith(d.path + '/')).length, dir = d.path.slice(0, d.path.length - baseName(d.path).length);
        return '<li><span class="path">📁 ' + esc(dir) + '<strong>' + hlPlain(baseName(d.path), D) + '</strong></span><span class="badge">' + esc(s.inDir(n)) + '</span>' +
          '<button type="button" class="btn" data-act="here" data-k="' + k + '">' + esc(s.here) + '</button>' +
          (NATIVE && d.abs ? '<button type="button" class="btn" data-act="opendir" data-k="' + k + '">' + esc(s.openDir) + '</button>' : '') + '</li>';
      }).join('') + '</ul>' + pager('d', pd, fd.length);
      if (T.length || DF.length) html += '<h3 class="sec-h" id="secFiles">' + esc(s.filesH) + '</h3>';
    }

    if (!T.length) {
      // Keine Suchbegriffe: alle Dateien im Bereich auflisten (z. B. alle .exe-Dateien)
      if (!D.length || DF.length) {
        stat.push([num(docs.length), s.sList]);
        if (sample) html += '<div class="more">' + s.enterSample + '</div>';
        const pf = pageSlice(docs.length, pageF); pageF = pf.page;
        html += !docs.length ? '<div class="empty">' + esc(s.noFiles) + '</div>' :
          pager('f', pf, docs.length) +
          '<ul class="flist">' + resultDocs.slice(pf.a, pf.b).map(d => '<li>' + selBox(d) + '<span class="path">' + esc(d.path) + '</span>' + metaHtml(d) + badges(d) + nativeBtns(d).replace('class="fact"', 'class="fact" style="padding:0"') + '</li>').join('') + '</ul>' +
          pager('f', pf, docs.length);
      } else if (sample) html += '<div class="more">' + s.enterSample + '</div>';
      $('stat').innerHTML = statHtml(stat); $('out').innerHTML = html; return;
    }

    stat.push([num(found.length), s.sFiles], [num(total), s.sHits], [num(docs.length), s.sScanned]);
    $('stat').innerHTML = statHtml(stat);
    if (!found.length) { $('out').innerHTML = html + '<div class="empty">' + esc(and && T.length > 1 ? s.noneAnd : s.none) + '</div>'; return; }
    const hl = str => { let o = '', p = 0, m; any.lastIndex = 0; while ((m = any.exec(str))) { if (!m[0].length) { any.lastIndex++; continue; } o += esc(str.slice(p, m.index)) + '<mark>' + esc(m[0]) + '</mark>'; p = m.index + m[0].length; } return o + esc(str.slice(p)); };
    const clip = str => str.length > 400 ? str.slice(0, 400) + ' …' : str;
    const pathHtml = d => { const n = baseName(d.path), dir = d.path.slice(0, d.path.length - n.length); return esc(dir) + (inName || d.text === null ? hl(n) : esc(n)); };
    const pf = pageSlice(found.length, pageF); pageF = pf.page;
    html += pager('f', pf, found.length) + found.slice(pf.a, pf.b).map((f, i) => {
      // Zeilen mit Treffern erst hier (nur für die angezeigte Seite) suchen
      const lines = f.d.text !== null ? f.d.text.split(/\r\n|\r|\n/) : [], hits = [];
      for (let x = 0; x < lines.length; x++) { any.lastIndex = 0; if (any.test(lines[x])) hits.push(x); }
      return '<details class="file"' + (i < 5 ? ' open' : '') + '><summary>' + selBox(f.d) + '<span class="path">' + pathHtml(f.d) + badges(f.d) + '</span>' + metaHtml(f.d) + '<span class="cnt">' + esc(s.hitsLines(f.sum, hits.length)) + '</span></summary>' +
      nativeBtns(f.d) +
      '<div class="tags">' + T.map((x, k) => '<span class="tag">' + esc(x) + ': ' + f.counts[k] + '</span>').join('') + '</div>' +
      (hits.length ? '<div class="hits">' + hits.slice(0, SHOW).map(x => '<div class="hit"><span class="ln">' + (x + 1) + '</span><span class="tx">' + hl(clip(lines[x])) + '</span></div>').join('') +
        (hits.length > SHOW ? '<div class="more">' + esc(s.moreLines(hits.length - SHOW)) + '</div>' : '') + '</div>'
        : '<div class="more" style="margin-left:24px">' + esc(f.d.lo ? s.loOnly : f.d.bin ? s.binOnly : f.d.big ? s.bigOnly : f.d.mem ? s.memOnly : s.nameOnly) + '</div>') +
      '</details>'; }).join('') + pager('f', pf, found.length);
    $('out').innerHTML = html;
  }

  /* ---------- Ordnerübersicht ---------- */
  // Baum aus den Ordnern im Bereich und den gefundenen Dateien. Unterordner werden erst beim Aufklappen gezeichnet.
  function buildTree(docs, inScope) {
    const base = scope;
    const root = { path: base, name: base ? base : (rootAbs || t().treeRoot), abs: base ? dirAbs.get(base) : rootAbs, kids: [], files: [], depth: 0 };
    const map = new Map([[base, root]]);
    const parentOf = p => { const i = p.lastIndexOf('/'); return i < 0 ? '' : p.slice(0, i); };
    const get = p => {
      let n = map.get(p); if (n) return n;
      const par = get(parentOf(p));
      n = { path: p, name: baseName(p), abs: dirAbs.get(p), kids: [], files: [], depth: par.depth + 1 };
      map.set(p, n); par.kids.push(n); return n;
    };
    for (const d of allDirs) if (inScope(d.path)) get(d.path);
    for (const d of docs) get(parentOf(d.path)).files.push(d);
    let maxDepth = 0;
    const sum = n => {
      n.kids.sort((a, b) => collator.compare(a.name, b.name)); n.files.sort((a, b) => collator.compare(baseName(a.path), baseName(b.path)));
      n.td = n.kids.length; n.tf = n.files.length; n.ts = 0; n.hasSize = false;
      for (const f of n.files) if (f.size != null) { n.ts += f.size; n.hasSize = true; }
      for (const k of n.kids) { sum(k); n.td += k.td; n.tf += k.tf; n.ts += k.ts; n.hasSize = n.hasSize || k.hasSize; }
      if (n.depth > maxDepth) maxDepth = n.depth;
    };
    sum(root);
    const empty = [...map.values()].filter(n => n !== root && !filled.has(n.path));
    return { root, maxDepth, empty, nodes: [] };
  }
  const nodeInfo = n => t().tInfo(n.kids.length, n.td, n.files.length, n.tf, n.hasSize ? fmtSize(n.ts) : '');
  function nodeHtml(n) {
    const s = t(), k = lastTree.nodes.push(n) - 1, dk = dref(n);
    const tag = !filled.has(n.path) ? ' <span class="badge">' + esc(s.tEmpty) + '</span>' : !n.tf ? ' <span class="badge">' + esc(s.tNoMatch) + '</span>' : '';
    return '<details class="tn" data-t="' + k + '"><summary><span class="tname">📁 ' + esc(n.name) + tag + '</span><span class="tinfo">' + esc(nodeInfo(n)) + '</span>' +
      '<button type="button" class="btn" data-act="here" data-k="' + dk + '">' + esc(s.here) + '</button>' +
      (NATIVE && n.abs ? '<button type="button" class="btn" data-act="opendir" data-k="' + dk + '">' + esc(s.openDir) + '</button>' : '') +
      '</summary><div class="tc"></div></details>';
  }
  const TFILES = 200;
  const fileLi = d => '<li>' + selBox(d) + '<span class="fname">📄 ' + esc(baseName(d.path)) + badges(d) + '</span>' + metaHtml(d) + nativeBtns(d, 'fbtns') + '</li>';
  function fillNode(el, all) {
    const n = lastTree.nodes[+el.dataset.t]; if (!n) return;
    el._filled = true;
    const lim = all ? n.files.length : TFILES;
    el.querySelector('.tc').innerHTML = n.kids.map(nodeHtml).join('') +
      (n.files.length ? '<ul class="tfiles">' + n.files.slice(0, lim).map(fileLi).join('') + '</ul>' : '') +
      (n.files.length > lim ? '<button type="button" class="btn" style="margin:6px 0 6px 18px" data-act="tmore" data-t="' + el.dataset.t + '">' + esc(t().tMore(n.files.length - lim)) + '</button>' : '');
  }
  function renderTree(searching, inScope) {
    const s = t();
    const tr = lastTree = buildTree(resultDocs, inScope), r = tr.root;
    const nDirs = r.td;
    $('stat').innerHTML = statHtml([[num(nDirs), s.tStats[0]], [num(r.tf), s.tStats[1]], [num(tr.maxDepth), s.tStats[2]], [num(tr.empty.length), s.tStats[3]], r.hasSize ? [fmtSize(r.ts), s.tStats[4]] : null]);
    let html = '<div class="tools no-print"><button type="button" class="btn" data-act="tcopy">' + esc(s.tCopy) + '</button><button type="button" class="btn" data-act="tcopyf">' + esc(s.tCopyF) + '</button></div>';
    if (searching) html += '<p class="hint">' + esc(s.tSearchNote(r.tf)) + '</p>';
    if (!nDirs && !r.tf) { $('out').innerHTML = html + '<div class="empty">' + esc(s.tNone) + '</div>'; return; }
    html += '<div class="troot">📁 ' + esc(r.name) + ' <span class="tinfo">' + esc(nodeInfo(r)) + '</span></div><div class="tree">' +
      r.kids.map(nodeHtml).join('') +
      (r.files.length ? '<ul class="tfiles">' + r.files.slice(0, TFILES).map(fileLi).join('') + '</ul>' : '') +
      (r.files.length > TFILES ? '<button type="button" class="btn" style="margin:6px 0 6px 18px" data-act="tmore" data-t="root">' + esc(s.tMore(r.files.length - TFILES)) + '</button>' : '') + '</div>';
    if (tr.empty.length || (!NATIVE && source && source.kind === 'web' && source.files.some(f => f.webkitRelativePath))) {
      html += '<details class="file" style="margin-top:14px"><summary><span class="path">' + esc(s.tEmptyH(tr.empty.length)) + '</span></summary><p class="hint" style="margin:0 0 8px 24px">' + esc(s.tEmptyNote) +
        (!NATIVE && source && source.kind === 'web' && source.files.some(f => f.webkitRelativePath) ? ' ' + esc(s.tEmptyWeb) : '') + '</p>' +
        (tr.empty.length ? '<ul class="dirs">' + tr.empty.slice(0, 2000).map(n => { const k = dref(n); return '<li><span class="path">📁 ' + esc(n.path) + '</span>' +
          (NATIVE && n.abs ? '<button type="button" class="btn" data-act="opendir" data-k="' + k + '">' + esc(s.openDir) + '</button>' : '') + '</li>'; }).join('') + '</ul>' : '') + '</details>';
    }
    $('out').innerHTML = html;
    // eine Ebene sofort aufklappen, wenn es nur einen Ordner oben gibt
    if (r.kids.length === 1 && !r.files.length) { const el = $('out').querySelector('.tn'); if (el) { el.open = true; fillNode(el); } }
  }
  function treeText(withFiles) {
    const tr = lastTree; if (!tr) return '';
    const out = ['📁 ' + tr.root.name + '  (' + nodeInfo(tr.root) + ')'];
    const rec = (n, pre) => {
      const items = n.kids.map(k => ({ k })).concat(withFiles ? n.files.map(f => ({ f })) : []);
      items.forEach((it, i) => {
        const last = i === items.length - 1, con = last ? '└── ' : '├── ';
        if (it.k) { out.push(pre + con + it.k.name + '/  (' + nodeInfo(it.k) + ')'); rec(it.k, pre + (last ? '    ' : '│   ')); }
        else out.push(pre + con + baseName(it.f.path) + (it.f.size != null ? '  (' + fmtSize(it.f.size) + ')' : ''));
      });
    };
    rec(tr.root, '');
    return out.join('\n');
  }
  function treeTsv() {
    const tr = lastTree, s = t(); if (!tr) return '';
    const rows = [s.tsvDirs.concat(NATIVE ? [L === 'en' ? 'Full path' : 'Vollständiger Pfad'] : [])];
    const rec = n => { rows.push([n === tr.root ? tr.root.name : n.path, n.depth, n.kids.length, n.td, n.files.length, n.tf, n.hasSize ? n.ts : '', n !== tr.root && !filled.has(n.path) ? s.yes : ''].concat(NATIVE ? [n.abs || ''] : [])); n.kids.forEach(rec); };
    rec(tr.root);
    return rows;
  }

  /* ---------- Doppelte ---------- */
  const hex = buf => [...new Uint8Array(buf)].map(x => x.toString(16).padStart(2, '0')).join('');
  const canHash = d => !!(d.abs ? NATIVE : d.file || d.sample);
  function dupCandidates() {
    // gleicher Inhalt: nur Dateien, deren Größe mit einer anderen übereinstimmt (unbekannte Größe: alle)
    const bySize = new Map(), unknown = [];
    let empty = 0;
    for (const d of resultDocs) {
      if (!canHash(d)) continue;
      if (d.size == null) { unknown.push(d); continue; }
      if (d.size === 0) { empty++; continue; }
      const a = bySize.get(d.size); if (a) a.push(d); else bySize.set(d.size, [d]);
    }
    const cand = unknown.slice();
    for (const a of bySize.values()) if (a.length > 1) cand.push(...a);
    return { cand, unknown: unknown.length, empty };
  }
  function dupGroups() {
    const groups = new Map();
    const add = (key, d) => { const a = groups.get(key); if (a) a.push(d); else groups.set(key, [d]); };
    let info = {};
    if (dupMode === 'content') {
      const c = dupCandidates(); info = c;
      for (const d of c.cand) if (d.hash) add(d.hash, d);
    } else for (const d of resultDocs) add(lc(baseName(d.path)) + (dupMode === 'namesize' ? '|' + (d.size ?? '?') : ''), d);
    // Die erste Datei jeder Gruppe „bleibt“: die älteste, bei gleichem Datum die mit dem kürzesten Namen (eher das Original als „… Kopie“)
    const keepFirst = (x, y) => (x.mtime ?? 1e15) - (y.mtime ?? 1e15) || baseName(x.path).length - baseName(y.path).length || byPath(x, y);
    const list = [...groups.values()].filter(a => a.length > 1).map(a => { a.sort(keepFirst); const sz = a[0].size; return { a, size: sz, waste: dupMode === 'name' ? a.slice(1).reduce((x, d) => x + (d.size || 0), 0) : (sz || 0) * (a.length - 1) }; });
    list.sort((x, y) => y.waste - x.waste || y.a.length - x.a.length || collator.compare(baseName(x.a[0].path), baseName(y.a[0].path)));
    return { list, info };
  }
  async function hashAll(list) {
    const h = hashing = { a: 0, b: list.length, cancel: false };
    run(true);
    const upd = () => { const el = $('dupProg'); if (el) el.textContent = t().dRun(h.a, h.b); };
    try {
      for (let i = 0; i < list.length && !h.cancel; ) {
        const d0 = list[i];
        if (d0.abs) {
          const part = []; while (i < list.length && part.length < 20 && list[i].abs) part.push(list[i++]);
          const res = await NATIVE.hashFiles(part.map(d => d.abs));
          part.forEach((d, k) => { if (res && res[k]) d.hash = res[k]; else d.hashErr = 'read'; });
          h.a += part.length;
        } else {
          i++;
          try {
            if (d0.file) {
              if (d0.file.size > WEB_HASH_MAX) d0.hashErr = 'big';
              else d0.hash = hex(await crypto.subtle.digest('SHA-256', await d0.file.arrayBuffer()));
            } else d0.hash = hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(d0.text ?? d0.path)));
          } catch (e) { d0.hashErr = 'read'; }
          h.a++;
        }
        upd();
        if (h !== hashing) return;
      }
    } catch (e) { DS.addLog('error', 'hash: ' + (e && e.message || e), e && e.stack); }
    if (h === hashing) { hashing = null; run(true); }
  }
  let lastDupList = [];
  function renderDups() {
    const s = t();
    let html = '<div class="dupctl no-print"><label class="sortl">' + esc(s.dMode) + ' <select id="dupMode">' +
      [['content', s.dContent], ['namesize', s.dNameSize], ['name', s.dName]].map(([v, l]) => '<option value="' + v + '"' + (v === dupMode ? ' selected' : '') + '>' + esc(l) + '</option>').join('') + '</select></label>';
    if (dupMode === 'content') {
      const c = dupCandidates(), need = c.cand.filter(d => !d.hash && !d.hashErr);
      if (hashing) {
        html += '<span id="dupProg" role="status" aria-live="polite">' + esc(s.dRun(hashing.a, hashing.b)) + '</span><button type="button" class="btn" data-act="dupcancel">' + esc(s.dCancel) + '</button></div>';
        $('stat').innerHTML = ''; $('out').innerHTML = html; lastDupList = []; return;
      }
      if (need.length) {
        const sz = need.reduce((x, d) => x + (d.size || 0), 0);
        html += '<button type="button" class="btn pri" data-act="dupstart">' + esc(s.dStart) + '</button></div><p class="hint">' + esc(c.unknown && c.unknown === need.length ? s.dNeedAll(need.length) : s.dNeed(need.length, sz ? fmtSize(sz) : '')) + '</p>';
        $('stat').innerHTML = ''; $('out').innerHTML = html; lastDupList = []; return;
      }
    }
    const g = dupGroups(), list = lastDupList = g.list;
    const nFiles = list.reduce((x, y) => x + y.a.length, 0), nWaste = list.reduce((x, y) => x + y.a.length - 1, 0), waste = list.reduce((x, y) => x + y.waste, 0);
    const anySel = NATIVE && list.some(y => y.a.some(canSel));
    if (anySel) html += '<button type="button" class="btn" data-act="dupsel" title="' + esc(s.dSelectH) + '">' + esc(s.dSelect) + '</button>';
    html += '</div>';
    if (anySel) html += '<p class="hint">' + esc(s.dSelectH) + '</p>';
    $('stat').innerHTML = statHtml([[num(list.length), s.dStats[0]], [num(nFiles), s.dStats[1]], [num(nWaste) + (waste ? ' · ' + fmtSize(waste) : ''), s.dStats[2]]]);
    const notes = [];
    if (dupMode === 'content') {
      const errs = resultDocs.filter(d => d.hashErr === 'read').length, big = resultDocs.filter(d => d.hashErr === 'big').length, info = g.info;
      if (errs) notes.push(s.dSkip(errs)); if (big) notes.push(s.dBig(big)); if (info.empty > 1) notes.push(s.dEmpty(info.empty));
    }
    if (notes.length) html += '<p class="hint">' + esc(notes.join(' ')) + '</p>';
    if (!list.length) { $('out').innerHTML = html + '<div class="empty">' + esc(s.dNone) + '</div>'; return; }
    const pg = pageSlice(list.length, pageG); pageG = pg.page;
    html += pager('g', pg, list.length) + list.slice(pg.a, pg.b).map((y, i) =>
      '<details class="file dg"' + (i < 10 ? ' open' : '') + '><summary><span class="path">' + esc(s.dGroup(y.a.length, baseName(y.a[0].path), dupMode !== 'name' && y.size != null ? fmtSize(y.size) : '')) + '</span>' +
      (y.waste ? '<span class="cnt">' + esc(s.dWaste(fmtSize(y.waste))) + '</span>' : '') + '</summary><ul class="flist">' +
      y.a.map((d, k) => '<li>' + selBox(d) + '<span class="path">' + esc(d.path) + (k === 0 ? ' <span class="badge">' + esc(s.dKeep) + '</span>' : '') + '</span>' + metaHtml(d) + nativeBtns(d).replace('class="fact"', 'class="fact" style="padding:0"') + '</li>').join('') +
      '</ul></details>').join('') + pager('g', pg, list.length);
    $('out').innerHTML = html;
  }

  /* ---------- Auswahl (nur Programme) ---------- */
  function updSelBar() {
    const s = t(), selectable = resultDocs.filter(canSel).length;
    $('selBar').hidden = !NATIVE || (!selectable && !sel.size);
    if ($('selBar').hidden) return;
    let size = 0, known = false;
    for (const d of sel.values()) if (d.size != null) { size += d.size; known = true; }
    $('selCount').textContent = s.selN(sel.size, known ? fmtSize(size) : '');
    $('selAll').textContent = s.selAll(selectable);
    $('selAll').disabled = !selectable;
    $('selNone').disabled = $('selCopy').disabled = $('selMove').disabled = !sel.size;
  }
  function setSel(d, on) { if (!canSel(d)) return; if (on) sel.set(d.abs, d); else sel.delete(d.abs); }
  function syncBoxes() { document.querySelectorAll('#out input.sel').forEach(b => { const d = refs[+b.dataset.r]; if (d) b.checked = sel.has(d.abs); }); updSelBar(); }

  /* ---------- Tabelle kopieren ---------- */
  const tsvCell = v => String(v ?? '').replace(/[\t\r\n]+/g, ' ');
  const toTsv = rows => rows.map(r => r.map(tsvCell).join('\t')).join('\r\n');
  function filesRows(docs) {
    const s = t();
    return [s.tsvFiles.concat(NATIVE ? [L === 'en' ? 'Full path' : 'Vollständiger Pfad'] : [])].concat(docs.map(d => { const n = baseName(d.path);
      return [d.path, n, d.path.slice(0, d.path.length - n.length).replace(/\/$/, ''), d.size ?? '', isoDate(d.mtime)].concat(NATIVE ? [d.abs || ''] : []); }));
  }
  function dupRows() {
    const s = t(), rows = [s.tsvDups.concat(NATIVE ? [L === 'en' ? 'Full path' : 'Vollständiger Pfad'] : [])];
    lastDupList.forEach((y, i) => y.a.forEach(d => rows.push([i + 1, d.path, d.size ?? '', isoDate(d.mtime)].concat(NATIVE ? [d.abs || ''] : []))));
    return rows;
  }
  async function copyText(btn, text, label) {
    const old = btn.textContent;
    try { await navigator.clipboard.writeText(text); btn.textContent = label || t().copied; } catch (e) { btn.textContent = t().copyFail; }
    setTimeout(() => { btn.textContent = old; }, 1800);
  }

  /* ---------- Dateityp-Auswahl ---------- */
  function fillPresets() {
    const cur = $('ext').value;
    $('ext').innerHTML = PRESETS.map(p => '<option value="' + p.id + '">' + esc(p[L]) + (p.x && p.id !== 'txt' ? ' – ' + esc(p.x.split(/,\s*/).slice(0, 3).join(' ')) + ' …' : '') + '</option>').join('');
    $('ext').value = cur || 'txt';
  }
  function syncPreset() {
    const v = $('extIn').value.trim().replace(/\s*,\s*/g, ', ').toLowerCase();
    const p = PRESETS.find(x => x.x !== null && x.x.toLowerCase() === v);
    $('ext').value = p ? p.id : 'custom';
  }
  function suggest() {
    const v = $('extIn').value, i = v.lastIndexOf(','), pre = i < 0 ? '' : v.slice(0, i + 1).replace(/\s*$/, ' '), last = lc(v.slice(i + 1).trim());
    const have = new Set(v.split(',').map(x => lc(x.trim())));
    $('extList').innerHTML = SUGGEST.filter(x => !have.has(lc(x)) && (!last || lc(x).startsWith(last) || lc(x).startsWith('.' + last))).slice(0, 40).map(x => '<option value="' + esc(pre + x) + '">').join('');
  }
  function typesChanged() { try { localStorage.setItem(EXT_KEY, $('extIn').value); } catch (e) {} syncPreset(); reload(); }

  /* ---------- Sprache ---------- */
  function applyLang() {
    const s = t();
    document.querySelectorAll('[data-i]').forEach(el => { const v = s[el.dataset.i]; if (typeof v === 'string') { if (/<a /.test(v)) el.innerHTML = v; else el.textContent = v; } });
    if (NATIVE) document.querySelector('[data-i=lead]').textContent = s.leadApp;
    document.title = L === 'en' ? 'Document Search – search files, contents and folders | Dokumentensuche' : 'Dokumentensuche – Dateien, Inhalte und Ordner durchsuchen | Document Search';
    $('q').placeholder = L === 'en' ? 'invoice, "John Smith", 2024' : 'Rechnung, "Max Müller", 2024';
    $('nq').placeholder = L === 'en' ? 'draft, old' : 'Entwurf, alt';
    $('viewGroup').setAttribute('aria-label', s.view); $('sizeUnit').setAttribute('aria-label', s.unit);
    if (xdlg && xdlg.open && !xrun) xdlg.close();
    $('dq').placeholder = s.dqPh; $('ex').placeholder = '#recycle, @eaDir, .git'; $('dfq').placeholder = s.dfqPh; $('pathIn').placeholder = s.pathPh;
    $('lnkAbout').href = 'about.html' + (L === 'en' ? '?lang=en' : '');
    $('lnkInfo').href = 'https://schelter87.github.io/Dokumentensuche/info/' + (L === 'en' ? 'en/' : '');
    document.querySelectorAll('input[name=lang]').forEach(r => r.checked = r.value === L);
    fillPresets(); syncPreset();
    if (sample) {
      if (['', 'Rechnung, Müller', 'invoice, Smith'].includes($('q').value)) $('q').value = L === 'en' ? 'invoice, Smith' : 'Rechnung, Müller';
      loadSample();
    } else $('src').textContent = loadedMsg;
    run();
  }
  document.querySelectorAll('input[name=lang]').forEach(r => r.addEventListener('change', () => { if (r.checked) DS.setLang(r.value); }));
  DS.onLang(l => { L = l === 'en' ? 'en' : 'de'; applyLang(); });

  /* ---------- Bedienung ---------- */
  const later = () => { clearTimeout(timer); timer = setTimeout(run, 160); };
  ['q', 'nq', 'dq', 'dfq'].forEach(id => $(id).addEventListener('input', later));
  ['cs', 'ww', 'fn', 'mode'].forEach(id => $(id).addEventListener('change', run));
  $('ext').addEventListener('change', () => { const p = PRESETS.find(x => x.id === $('ext').value); if (p && p.x !== null) { $('extIn').value = p.x; typesChanged(); } else $('extIn').focus(); });
  $('extIn').addEventListener('input', () => { suggest(); syncPreset(); });
  $('extIn').addEventListener('focus', suggest);
  $('extIn').addEventListener('change', typesChanged);
  $('extIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); typesChanged(); } });
  $('dir').addEventListener('change', e => { if (e.target.files.length) loadWeb([...e.target.files]); });
  $('files').addEventListener('change', e => { if (e.target.files.length) loadWeb([...e.target.files]); });
  // Alle auf-/zuklappen; in der Ordnerübersicht Ebene für Ebene (Unterordner werden erst beim Aufklappen gezeichnet)
  $('openAll').addEventListener('click', () => {
    const ds = [...document.querySelectorAll('#out details')], open = ds.some(d => !d.open);
    if (open && view === 'tree') {
      let guard = 0, closed;
      while ((closed = [...document.querySelectorAll('#out details.tn:not([open])')]).length && guard++ < 60 && document.querySelectorAll('#out details.tn').length < 5000)
        closed.forEach(d => { d.open = true; if (!d._filled) fillNode(d); });
      document.querySelectorAll('#out details:not(.tn)').forEach(d => d.open = true);
    } else ds.forEach(d => d.open = open);
    $('openAll').textContent = open ? t().closeAll : t().openAll;
  });
  $('copy').addEventListener('click', () => copyText($('copy'), lastList.join('\n')));
  $('copyTsv').addEventListener('click', () => {
    const rows = view === 'tree' ? treeTsv() : view === 'dups' ? dupRows() : filesRows(resultDocs);
    copyText($('copyTsv'), toTsv(rows), t().copiedN(Math.max(0, rows.length - 1)));
  });
  $('print').addEventListener('click', () => { document.querySelectorAll('#out details:not(.tn)').forEach(d => d.open = true); window.print(); });
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('button[data-act]'); if (!btn || !$('out').contains(btn) && !$('scope').contains(btn)) return;
    // Knöpfe in einer Zeile zum Aufklappen sollen nicht auf- oder zuklappen
    if (btn.closest('summary')) e.preventDefault();
    const act = btn.dataset.act, k = +btn.dataset.k;
    if (act === 'page') { goPage(btn.dataset.sec, +btn.dataset.p); return; }
    if (act === 'unscope') { scope = ''; run(); return; }
    if (act === 'here') { const d = drefs[k]; if (d) { scope = d.path; $('dq').value = ''; run(); $('resH').scrollIntoView({ block: 'start' }); } return; }
    if (act === 'opendir') { const d = drefs[k]; if (d && d.abs) NATIVE.openPath(d.abs); return; }
    if (act === 'tmore') { if (btn.dataset.t === 'root') { const r = lastTree.root; btn.insertAdjacentHTML('beforebegin', '<ul class="tfiles">' + r.files.slice(TFILES).map(fileLi).join('') + '</ul>'); btn.remove(); } else { const el = btn.closest('details.tn'); if (el) fillNode(el, true); } return; }
    if (act === 'tcopy' || act === 'tcopyf') { copyText(btn, treeText(act === 'tcopyf')); return; }
    if (act === 'dupstart') { const c = dupCandidates(); hashAll(c.cand.filter(d => !d.hash && !d.hashErr)); return; }
    if (act === 'dupcancel') { if (hashing) { hashing.cancel = true; hashing = null; run(true); } return; }
    if (act === 'dupsel') { for (const y of lastDupList) y.a.forEach((d, i) => setSel(d, i > 0)); syncBoxes(); return; }
    const d = refs[+btn.dataset.r]; if (!d || !d.abs || !NATIVE) return;
    if (act === 'open') NATIVE.openPath(d.abs); else if (act === 'reveal') NATIVE.showInFolder(d.abs);
  });
  // Unterordner erst beim Aufklappen zeichnen
  $('out').addEventListener('toggle', e => { const el = e.target; if (el.classList && el.classList.contains('tn') && el.open && !el._filled) fillNode(el); }, true);
  // Kästchen in einer Zeile zum Aufklappen: nur auswählen, nicht auf- oder zuklappen
  $('out').addEventListener('click', e => { if (e.target.matches && e.target.matches('summary input.sel')) { e.preventDefault(); const b = e.target; setTimeout(() => { b.checked = !b.checked; b.dispatchEvent(new Event('change', { bubbles: true })); }); } });

  // Seiten: direkt eine Seitenzahl eingeben, Einträge pro Seite; Auswahl-Kästchen; Art der Doppelten
  $('out').addEventListener('change', e => {
    const el = e.target;
    if (el.classList.contains('pgin')) goPage(el.dataset.sec, Math.round(+el.value) || 1);
    else if (el.classList.contains('pgsel')) { PS = +el.value; try { localStorage.setItem(PS_KEY, PS); } catch (x) {} run(true); }
    else if (el.classList.contains('sel')) { const d = refs[+el.dataset.r]; if (d) { setSel(d, el.checked); updSelBar(); } }
    else if (el.id === 'dupMode') { dupMode = el.value; pageG = 1; run(true); }
  });

  // Ansicht und Sortierung
  document.querySelectorAll('.vbtn').forEach(b => b.addEventListener('click', () => { if (view !== b.dataset.view) { view = b.dataset.view; $('openAll').textContent = t().openAll; run(); } }));
  $('sort').addEventListener('change', () => run());
  // Filter nach Größe und Datum
  ['sizeMin', 'sizeMax'].forEach(id => $(id).addEventListener('input', later));
  ['sizeUnit', 'dateFrom', 'dateTo'].forEach(id => $(id).addEventListener('change', () => run()));
  $('withMeta').addEventListener('change', () => { try { localStorage.setItem(META_KEY, $('withMeta').checked ? '1' : '0'); } catch (e) {} if (source && source.kind === 'native') reload(); });

  // Auswahl
  $('selPage').addEventListener('click', () => { document.querySelectorAll('#out input.sel').forEach(b => { const d = refs[+b.dataset.r]; if (d) setSel(d, true); }); syncBoxes(); });
  $('selAll').addEventListener('click', () => { resultDocs.forEach(d => setSel(d, true)); syncBoxes(); });
  $('selNone').addEventListener('click', () => { sel.clear(); syncBoxes(); });
  $('selCopy').addEventListener('click', () => openXfer('copy'));
  $('selMove').addEventListener('click', () => openXfer('move'));

  /* ---------- Kopieren nach … / Verschieben nach … (nur Programme) ---------- */
  let xdlg = null, xrun = null;
  // Liegt abs im eingelesenen Ordner? Dann relativer Pfad mit /, sonst null.
  function relInRoot(abs) {
    if (!rootAbs) return null;
    const sep = rootAbs.includes('\\') || /^[A-Za-z]:/.test(rootAbs) ? '\\' : '/', win = sep === '\\';
    const root = rootAbs.replace(/[\\/]+$/, ''), a = win ? abs.toLowerCase() : abs, r = win ? root.toLowerCase() : root;
    if (!a.startsWith(r + sep)) return null;
    return abs.slice(root.length + 1).split(sep).filter(Boolean).join('/');
  }
  function openXfer(mode) {
    const items = [...sel.values()]; if (!items.length || !NATIVE || !NATIVE.transfer) return;
    const s = t(), q = x => xdlg.querySelector(x);
    if (!xdlg) {
      xdlg = document.createElement('dialog'); xdlg.id = 'dlgXfer'; xdlg.setAttribute('aria-labelledby', 'xHead'); document.body.appendChild(xdlg);
      xdlg.addEventListener('cancel', e => { if (xrun) e.preventDefault(); });
      xdlg.addEventListener('close', () => { if (xdlg._opener) xdlg._opener.focus(); });
    }
    let last = ''; try { last = localStorage.getItem(TARGET_KEY) || ''; } catch (e) {}
    const ex = items[0].path;
    xdlg.innerHTML =
      '<div class="dlg-head"><h2 id="xHead">' + esc(mode === 'move' ? s.xHeadM(items.length) : s.xHeadC(items.length)) + '</h2><button type="button" class="dlg-x" id="xX" aria-label="' + esc(s.xClose) + '">×</button></div>' +
      '<div class="dlg-body" id="xBody">' +
      '<div class="field"><label class="lb" for="xTarget">' + esc(s.xTarget) + '</label><p class="hint" id="xTargetH">' + esc(s.xTargetH) + '</p>' +
        '<div class="trow"><input id="xTarget" type="text" autocomplete="off" spellcheck="false" aria-describedby="xTargetH" value="' + esc(last) + '"><button type="button" class="btn" id="xPick">' + esc(s.xPick) + '</button></div></div>' +
      '<fieldset><legend class="lb">' + esc(s.xStruct) + '</legend>' +
        '<label class="radio"><input type="radio" name="xKeep" value="1" checked><span>' + esc(s.xKeep) + '<br><span class="hint">' + esc(s.xKeepH(ex)) + '</span></span></label>' +
        '<label class="radio"><input type="radio" name="xKeep" value="0"><span>' + esc(s.xFlat) + '<br><span class="hint">' + esc(s.xFlatH) + '</span></span></label></fieldset>' +
      '<div class="field"><label class="lb" for="xConf">' + esc(s.xConf) + '</label><select id="xConf" style="width:100%">' +
        '<option value="rename">' + esc(s.xRename) + '</option><option value="skip">' + esc(s.xSkip) + '</option><option value="replace">' + esc(s.xReplace) + '</option></select>' +
        '<p class="note warn" id="xWarn" hidden style="margin:8px 0 0">' + esc(s.xReplaceW) + '</p></div>' +
      '<p class="note">' + esc(mode === 'move' ? s.xMoveNote : s.xCopyNote) + '</p>' +
      '<div id="xProg" hidden><div class="bar"><i></i></div><p class="hint" id="xProgT" style="margin-top:6px"></p></div>' +
      '<div id="xOut" role="status" aria-live="polite"></div>' +
      '</div><div class="dlg-foot" id="xFoot"><button type="button" class="btn" id="xCancel">' + esc(s.xCancel) + '</button><button type="button" class="btn pri" id="xGo">' + esc(mode === 'move' ? s.xGoM : s.xGoC) + '</button></div>';
    xdlg._opener = document.activeElement;
    q('#xX').addEventListener('click', () => { if (xrun) xrun.stop = true; else xdlg.close(); });
    q('#xCancel').addEventListener('click', () => xdlg.close());
    q('#xPick').addEventListener('click', async () => { const d = await NATIVE.pickFolder(); if (d) q('#xTarget').value = d; });
    q('#xConf').addEventListener('change', () => { q('#xWarn').hidden = q('#xConf').value !== 'replace'; });
    q('#xTarget').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); q('#xGo').click(); } });
    q('#xGo').addEventListener('click', () => doXfer(mode, items));
    if (typeof xdlg.showModal === 'function') xdlg.showModal(); else xdlg.setAttribute('open', '');
    q('#xTarget').focus();
  }
  const errText = x => { const s = t(); return (s.xErr[x.msg] || x.msg) + (x.step && s.xStep[x.step] && x.status === 'error' ? ' ' + s.xStep[x.step] : '') + (x.os != null ? ' (' + s.xCode + ' ' + x.os + ')' : ''); };
  const PERM = ['PermissionDenied', 'EACCES', 'EPERM', 'EBUSY'];
  async function doXfer(mode, items) {
    const s = t(), q = x => xdlg.querySelector(x);
    let target = q('#xTarget').value.trim().replace(/^"(.*)"$/, '$1');
    if (/^[A-Za-z]:$/.test(target)) target += '\\'; // ganzes Laufwerk, z. B. E: → E:\
    if (!target) { q('#xOut').innerHTML = '<p class="note warn">' + esc(s.xNeed) + '</p>'; q('#xTarget').focus(); return; }
    const keep = q('input[name=xKeep]:checked').value === '1', conflict = q('#xConf').value;
    try { localStorage.setItem(TARGET_KEY, target); } catch (e) {}
    xdlg.querySelectorAll('#xBody input, #xBody select, #xBody button').forEach(x => x.disabled = true);
    q('#xOut').innerHTML = ''; q('#xProg').hidden = false;
    q('#xFoot').innerHTML = '<button type="button" class="btn" id="xStop">' + esc(s.xStop) + '</button>';
    const st = xrun = { stop: false }, results = [];
    q('#xStop').addEventListener('click', () => { st.stop = true; });
    let bad = false;
    for (let i = 0; i < items.length && !st.stop; i += 50) {
      const part = items.slice(i, i + 50);
      let r;
      try { r = await NATIVE.transfer({ mode, target, keep, conflict, items: part.map(d => ({ abs: d.abs, rel: d.path })) }); }
      catch (e) { r = { error: null, results: part.map(d => ({ src: d.abs, dst: null, status: 'error', msg: String(e && e.message || e) })) }; }
      if (r.error) { bad = true; break; }
      results.push(...r.results);
      q('#xProg .bar i').style.width = Math.round(results.length / items.length * 100) + '%';
      q('#xProgT').textContent = s.xRun(results.length, items.length);
    }
    xrun = null; q('#xProg').hidden = true;
    if (bad) {
      xdlg.querySelectorAll('#xBody input, #xBody select, #xBody button').forEach(x => x.disabled = false);
      q('#xOut').innerHTML = '<p class="note warn">' + esc(s.xBadTarget) + '</p>';
      q('#xFoot').innerHTML = '<button type="button" class="btn" id="xCancel">' + esc(s.xCancel) + '</button><button type="button" class="btn pri" id="xGo">' + esc(mode === 'move' ? s.xGoM : s.xGoC) + '</button>';
      q('#xCancel').addEventListener('click', () => xdlg.close()); q('#xGo').addEventListener('click', () => doXfer(mode, items));
      return;
    }
    // Ergebnis in die Liste übernehmen: verschobene Dateien bekommen den neuen Ort (oder fallen heraus, wenn er außerhalb liegt)
    const bySrc = new Map(items.map(d => [d.abs, d])), moved = [];
    const baseOf = p => p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1);
    let ren = 0;
    for (const r of results) {
      if (r.status !== 'ok') continue;
      const d = bySrc.get(r.src);
      if (d && r.dst && baseOf(r.dst) !== baseOf(r.src)) ren++;
      if (mode !== 'move' || !d) continue;
      const x = { d, path: d.path, abs: d.abs, dst: r.dst, removed: false };
      sel.delete(d.abs);
      const rel = relInRoot(r.dst);
      if (rel !== null) { d.abs = r.dst; d.path = rel; } else x.removed = true;
      moved.push(x);
    }
    if (moved.length) { const rm = new Set(moved.filter(x => x.removed).map(x => x.d)); if (rm.size) all = all.filter(d => !rm.has(d)); all.sort(byPath); }
    const c = st2 => results.filter(x => x.status === st2).length;
    const o = { ok: c('ok'), ren, skipped: c('skipped'), same: c('same'), error: c('error'), stopped: st.stop, left: items.length - results.length };
    const probs = results.filter(x => x.status === 'error' || x.status === 'skipped');
    q('#xOut').innerHTML = '<p class="note"><b>' + esc(s.xDone(mode, o)) + '</b></p>' +
      (probs.length ? '<ul class="xres">' + probs.slice(0, 200).map(x => '<li>' + esc(errText(x)) + ': ' + esc(x.src) + '</li>').join('') + (probs.length > 200 ? '<li>…</li>' : '') + '</ul>' : '') +
      (probs.some(x => PERM.includes(x.msg)) ? '<p class="note warn" style="margin-top:8px">' + esc(s.xPermHint) + '</p>' : '') +
      '<p class="hint" style="margin-top:8px">' + esc(s.xLogNote) + (mode === 'copy' && o.ok && relInRoot(target + (target.includes('\\') ? '\\' : '/') + 'x') !== null ? ' ' + esc(s.xReloadH) : '') + '</p>';
    q('#xFoot').innerHTML = '<button type="button" class="btn" id="xOpen">' + esc(s.xOpen) + '</button>' +
      (moved.length ? '<button type="button" class="btn" id="xUndo">' + esc(s.xUndo) + '</button>' : '') +
      '<button type="button" class="btn" id="xReload">' + esc(s.xReload) + '</button><button type="button" class="btn pri" id="xClose">' + esc(s.xClose) + '</button>';
    q('#xOpen').addEventListener('click', () => NATIVE.openPath(target));
    q('#xReload').addEventListener('click', () => { xdlg.close(); reload(); });
    q('#xClose').addEventListener('click', () => xdlg.close());
    if (moved.length) q('#xUndo').addEventListener('click', () => undoXfer(moved));
    q('#xClose').focus();
    run(true);
  }
  async function undoXfer(moved) {
    const s = t(), q = x => xdlg.querySelector(x);
    q('#xUndo').disabled = true;
    let res = [];
    try { res = await NATIVE.undoTransfer(moved.map(x => ({ src: x.abs, dst: x.dst }))); } catch (e) { DS.addLog('error', 'undoTransfer: ' + (e && e.message || e)); }
    let ok = 0;
    moved.forEach((x, i) => {
      if (!res[i] || res[i].status !== 'ok') return;
      ok++; x.d.path = x.path; x.d.abs = x.abs;
      if (x.removed) all.push(x.d);
    });
    all.sort(byPath);
    q('#xOut').insertAdjacentHTML('beforeend', '<p class="note"><b>' + esc(s.xUndone(ok, moved.length - ok)) + '</b></p>');
    q('#xUndo').remove();
    run(true);
  }
  $('out').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('pgin')) { e.preventDefault(); e.target.blur(); } });

  // Nur Dateien auflisten (Inhalt nicht lesen)
  $('listOnly').addEventListener('change', () => { try { localStorage.setItem(LO_KEY, $('listOnly').checked ? '1' : ''); } catch (e) {} reload(); });

  // Ordner ausschließen
  function exChanged() { try { localStorage.setItem(EX_KEY, $('ex').value); } catch (e) {} reload(); }
  $('ex').addEventListener('change', exChanged);
  $('ex').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); exChanged(); } });

  // Alle Eingaben zurücksetzen (mit Rückgängig). Geladene Dateien, Ordnerpfad und Einstellungen bleiben.
  const FIELDS = ['q', 'nq', 'dq', 'dfq', 'extIn', 'ex', 'sizeMin', 'sizeMax', 'sizeUnit', 'dateFrom', 'dateTo', 'sort'], CHECKS = ['cs', 'ww', 'fn', 'listOnly', 'withMeta'];
  const snapshot = () => ({ v: FIELDS.map(id => $(id).value), c: CHECKS.map(id => $(id).checked), mode: $('mode').value, scope });
  function applySnap(o) {
    const before = $('extIn').value + '|' + $('ex').value + '|' + $('listOnly').checked + '|' + $('withMeta').checked;
    FIELDS.forEach((id, i) => $(id).value = o.v[i]); CHECKS.forEach((id, i) => $(id).checked = o.c[i]); $('mode').value = o.mode; scope = o.scope;
    syncPreset();
    try { localStorage.setItem(EXT_KEY, $('extIn').value); localStorage.setItem(EX_KEY, $('ex').value); localStorage.setItem(LO_KEY, $('listOnly').checked ? '1' : ''); localStorage.setItem(META_KEY, $('withMeta').checked ? '1' : '0'); } catch (e) {}
    if (!FIELDS.slice(6, 11).some(id => $(id).value && $(id).value !== 'MB')) $('moreF').open = false;
    if (before !== $('extIn').value + '|' + $('ex').value + '|' + $('listOnly').checked + '|' + $('withMeta').checked) reload(); else run();
  }
  function resetMsg(text, withUndo) {
    const m = $('resetMsg');
    m.innerHTML = esc(text) + (withUndo ? ' <button type="button" class="btn" id="undo">' + esc(t().undo) + '</button>' : '');
    clearTimeout(resetMsg.t); resetMsg.t = setTimeout(() => { m.textContent = ''; }, 30000);
    if (withUndo) $('undo').addEventListener('click', () => { if (undoSnap) { applySnap(undoSnap); undoSnap = null; resetMsg(t().undone, false); } });
  }
  $('reset').addEventListener('click', () => {
    undoSnap = snapshot();
    applySnap({ v: ['', '', '', '', '.txt', DEFAULT_EX, '', '', 'MB', '', '', 'std'], c: [false, false, false, false, true], mode: 'and', scope: '' });
    resetMsg(t().resetDone, true); $('q').focus();
  });

  // Abbrechen und Fortschritt
  $('cancel').addEventListener('click', cancelJob);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && job && !$('busy').hidden && !document.querySelector('dialog[open]')) cancelJob(); });
  if (NATIVE && NATIVE.onProgress) NATIVE.onProgress(p => { if (prog && prog.phase === 'list') { prog.a = p.files; prog.b = p.dirs; renderProg(); } });

  // Web: Nach „Ordner wählen“ braucht der Browser bei großen Ordnern eine Weile, bevor er die Dateien übergibt
  let srcBefore = '';
  $('dir').addEventListener('click', () => { srcBefore = $('src').textContent; $('src').textContent = t().waitBrowser; });
  $('dir').addEventListener('cancel', () => { $('src').textContent = srcBefore; });

  // Ziehen & Ablegen
  const drop = $('drop');
  // Web: Ordner beim Hineinziehen selbst durchlaufen – mit Fortschritt, Abbrechen und ohne ausgeschlossene Ordner
  async function walk(entry, path, acc, dirs, j, isEx, depth) {
    if (j.cancel) return;
    if (entry.isFile) { const f = await new Promise((r, x) => entry.file(r, x)); f._path = path + f.name; acc.push(f); prog.a = acc.length; }
    else if (entry.isDirectory) {
      if (depth > 0 && isEx(entry.name)) { j.exDirs++; return; }
      dirs.push(path + entry.name); prog.b = dirs.length;
      const rd = entry.createReader(); let batch;
      do { batch = await new Promise((r, x) => rd.readEntries(r, x)); for (const e of batch) await walk(e, path + entry.name + '/', acc, dirs, j, isEx, depth + 1); } while (batch.length && !j.cancel);
    }
  }
  let depth = 0;
  document.addEventListener('dragenter', e => { e.preventDefault(); depth++; drop.classList.add('on'); });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('dragleave', () => { if (--depth <= 0) { depth = 0; drop.classList.remove('on'); } });
  document.addEventListener('drop', async e => {
    e.preventDefault(); depth = 0; drop.classList.remove('on');
    // Electron: echte Pfade → wie „Einlesen“, mit Öffnen / Im Ordner zeigen
    if (NATIVE && NATIVE.pathForFile) {
      const paths = [...e.dataTransfer.files].map(f => NATIVE.pathForFile(f)).filter(Boolean);
      if (paths.length) { loadNative(paths); return; }
    }
    const entries = [...(e.dataTransfer.items || [])].map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
    const j = startJob(); j.exDirs = 0;
    const acc = [], dirs = [], isEx = excluder(exList());
    if (entries.length) { for (const en of entries) { await walk(en, '', acc, dirs, j, isEx, 0); if (j.cancel) break; } }
    else acc.push(...e.dataTransfer.files);
    if (j.cancel) { if (j.user) cancelledBeforeRead(j); return; }
    if (acc.length || dirs.length) loadWeb(acc, dirs, j); else endJob(j);
  });
  // Tauri meldet hineingezogene Pfade über eigene Ereignisse (assets/native.js)
  document.addEventListener('ds-native-drag', e => drop.classList.toggle('on', !!(e.detail && e.detail.over)));
  document.addEventListener('ds-native-drop', e => { if (e.detail && e.detail.paths && e.detail.paths.length) loadNative(e.detail.paths); });

  // Programm: Ordnerpfad
  if (NATIVE) {
    $('nativeRow').hidden = false; $('pathH').hidden = false; $('webDir').hidden = true; $('withMetaRow').hidden = false;
    try { $('withMeta').checked = localStorage.getItem(META_KEY) !== '0'; } catch (e) {}
    try { $('pathIn').value = localStorage.getItem(PATH_KEY) || ''; } catch (e) {}
    const loadDir = () => { const dir = $('pathIn').value.trim().replace(/^"(.*)"$/, '$1'); if (!dir) { $('src').textContent = t().needPath; $('pathIn').focus(); return; } loadNative([dir]); };
    $('pathLoad').addEventListener('click', loadDir);
    $('pathIn').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); loadDir(); } });
    $('pathPick').addEventListener('click', async () => { const d = await NATIVE.pickFolder(); if (d) { $('pathIn').value = d; loadDir(); } });
  }

  // Start
  let savedExt = null; try { savedExt = localStorage.getItem(EXT_KEY); } catch (e) {}
  $('extIn').value = savedExt !== null ? savedExt : '.txt';
  let savedEx = null; try { savedEx = localStorage.getItem(EX_KEY); } catch (e) {}
  $('ex').value = savedEx !== null ? savedEx : DEFAULT_EX;
  try { $('listOnly').checked = localStorage.getItem(LO_KEY) === '1'; } catch (e) {}
  applyLang();
})();
