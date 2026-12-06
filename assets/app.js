/*
 * Dokumentensuche – die Suche (index.html).
 *
 * Woher die Dateien kommen:
 *   - Web:      „Ordner wählen“, „Dateien wählen“ oder Hineinziehen (File-Objekte, nur Lesen im Browser)
 *   - Programm: window.dsNative (Electron/Tauri, siehe assets/native.js) – Pfad eingeben, Ordner-Dialog,
 *               Hineinziehen mit Pfad; zusätzlich „Öffnen“, „Im Ordner zeigen“, „Ordner öffnen“
 *
 * Jede Datei: { path (relativ, mit /), abs (nur Programm), text (null bei Binär- oder zu großen Dateien), bin, big }
 * Jeder Ordner: { path, abs }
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
      pgInfo: (a, b, n) => a + '–' + b + ' von ' + n, pgNav: x => 'Seiten: ' + x, pgGo: 'Seite aufrufen'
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
      pgInfo: (a, b, n) => a + '–' + b + ' of ' + n, pgNav: x => 'Pages: ' + x, pgGo: 'Go to page'
    }
  };
  const SAMPLES = {
    de: [
      ['Beispiel/Notizen/2024-03-Besprechung.txt', 'Besprechung mit Max Müller am 12.03.2024\nThema: offene Rechnung Nr. 4711\nMax Müller sagt, die Rechnung wird bis Ende April bezahlt.\nNächster Termin: 02.05.2024'],
      ['Beispiel/Notizen/Einkauf.txt', 'Druckerpapier\nToner schwarz\nRechnung an Buchhaltung weiterleiten'],
      ['Beispiel/Kunden/Mueller.txt', 'Kunde: Max Müller\nAdresse: Hauptstraße 5, 10115 Berlin\nVertrag seit 2019\nLetzte Rechnung: 2024, bezahlt'],
      ['Beispiel/Kunden/Rechnungen 2024/Rechnung-4711.txt', 'Rechnung Nr. 4711\nKunde: Max Müller\nBetrag: 240,00 EUR'],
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
      ['Sample/Archive/draft-invoice.txt', 'Draft – invoice to Smith, not sent'],
      ['Sample/Archive/old.txt', 'Minutes 2018\nNothing to report.'],
      ['Sample/Programs/setup.exe', null], ['Sample/Programs/start.bat', '@echo off\necho Starting invoice program\nstart invoice.exe'],
      ['Sample/Programs/backup.sh', '#!/bin/sh\n# Backs up the Customers folder\ntar -czf customers.tar.gz Customers/']
    ]
  };

  /* ---------- Zustand ---------- */
  let L = DS.lang() === 'en' ? 'en' : 'de';
  const t = () => I[L];
  let all = [], allDirs = [], sample = true, source = null, scope = '', lastFound = [], lastShownDirs = [], lastList = [], loadedMsg = '', timer = 0;
  let job = null, prog = null, progTimer = 0, undoSnap = null;
  // Seiten zum Blättern (Dateien und Ordner getrennt) und Einträge pro Seite
  let pageF = 1, pageD = 1, PS = 100;
  try { const v = +localStorage.getItem(PS_KEY); if (PAGE_SIZES.includes(v)) PS = v; } catch (e) {}

  const dirsOf = paths => { const s = new Set(); for (const p of paths) { const parts = p.split('/'); for (let i = 1; i < parts.length; i++) s.add(parts.slice(0, i).join('/')); } return [...s].map(path => ({ path })); };
  function loadSample() {
    const m = parseTypes($('extIn').value), list = SAMPLES[L];
    const isEx = excluder(exList());
    const lo = $('listOnly').checked;
    all = list.filter(([p]) => typeOk(p, m) && !inExcluded(p, isEx, true)).map(([path, text]) => ({ path, text: lo ? null : text, bin: !lo && text === null, big: false, lo }));
    allDirs = dirsOf(list.map(x => x[0]));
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
    all = res; sample = false; scope = '';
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
    if ($('listOnly').checked) {
      // Nur auflisten: keinen Inhalt lesen
      freeOld();
      allDirs = dirsOf(kept.map(rel).concat((extraDirs || []).map(x => x + '/x')));
      finish(j, want.map(f => ({ path: rel(f), text: null, bin: false, big: false, mem: false, lo: true })), { listOnly: true, exDirs: j.exDirs || 0 });
      return;
    }
    prog = { phase: 'read', a: 0, b: want.length, frac: 0 }; renderProg(); freeOld();
    const res = []; let nameOnly = 0, used = 0, memSkip = 0;
    for (const f of want) {
      if (j.cancel) break;
      const d = { path: rel(f), text: null, bin: false, big: false, mem: false };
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
    try { r = await NATIVE.listPaths(paths, exList()); }
    catch (e) { if (j === job) { endJob(j); $('src').textContent = t().noDir + paths.join(', '); } return; }
    if (j.cancel && !j.user) return;
    if (r.cancelled || j.cancel) { cancelledBeforeRead(j); return; }
    if (r.error) { endJob(j); $('src').textContent = t().noDir + paths.join(', '); return; }
    if (r.rootDir) { $('pathIn').value = r.rootDir; try { localStorage.setItem(PATH_KEY, r.rootDir); } catch (e) {} }
    const m = parseTypes($('extIn').value), want = r.files.filter(f => typeOk(f.rel, m));
    if ($('listOnly').checked) {
      // Nur auflisten: keinen Inhalt lesen
      freeOld();
      allDirs = r.dirs.map(d => ({ path: d.rel, abs: d.abs }));
      finish(j, want.map(f => ({ path: f.rel, abs: f.abs, text: null, bin: false, big: false, mem: false, lo: true })), { listOnly: true, exDirs: r.excluded || 0, truncated: !!r.truncated });
      return;
    }
    prog = { phase: 'read', a: 0, b: want.length, frac: 0 }; renderProg(); freeOld();
    const res = []; let nameOnly = 0, used = 0, memSkip = 0, i = 0;
    try {
      // Das Programm liefert pro Aufruf höchstens etwa 64 MB Text und dann ggf. weniger Dateien als angefragt;
      // es geht dann mit der nächsten Datei weiter. Ist die Höchstmenge erreicht, nur noch Dateinamen aufnehmen.
      while (i < want.length && !j.cancel) {
        if (used >= TEXT_BUDGET) {
          for (; i < want.length; i++) { const f = want[i]; res.push({ path: f.rel, abs: f.abs, text: null, bin: false, big: false, mem: true }); nameOnly++; memSkip++; }
          break;
        }
        const part = want.slice(i, i + 50), cont = await NATIVE.readFiles(part.map(f => f.abs), MAX);
        if (j.cancel && !j.user) return;
        const n = Math.max(1, Math.min(part.length, (cont && cont.length) || 0));
        for (let k = 0; k < n; k++) {
          const f = part[k], c = (cont && cont[k]) || {};
          const d = { path: f.rel, abs: f.abs, text: c.text ?? null, bin: !!c.bin, big: !!c.big, mem: false };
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
    return '<nav class="pager no-print" aria-label="' + esc(s.pgNav(sec === 'd' ? s.dirsH : s.filesH)) + '">' +
      (pg.pages > 1 ? btn(1, s.pgFirst, pg.page === 1) + btn(pg.page - 1, s.pgPrev, pg.page === 1) +
        '<label class="pgnum">' + esc(s.pgPage) + ' <input type="number" class="pgin" data-sec="' + sec + '" min="1" max="' + pg.pages + '" value="' + pg.page + '" aria-label="' + esc(s.pgGo) + '"> ' + esc(s.pgOf) + ' ' + num(pg.pages) + '</label>' +
        btn(pg.page + 1, s.pgNext, pg.page === pg.pages) + btn(pg.pages, s.pgLast, pg.page === pg.pages) : '') +
      '<span class="pginfo">' + esc(s.pgInfo(num(pg.a + 1), num(pg.b), num(n))) + '</span>' +
      '<label class="pgsize">' + esc(s.pgSize) + ' <select class="pgsel">' + PAGE_SIZES.map(v => '<option' + (v === PS ? ' selected' : '') + '>' + v + '</option>').join('') + '</select></label></nav>';
  }
  function goPage(sec, p) {
    if (sec === 'd') pageD = p; else pageF = p;
    run(true);
    const h = $(sec === 'd' ? 'secDirs' : 'secFiles') || $('resH');
    h.scrollIntoView({ block: 'start' });
  }

  function run(keep) {
    if (!keep) { pageF = 1; pageD = 1; }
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

    let html = '', stat = [];
    // Ordner finden
    lastShownDirs = [];
    if (D.length) {
      const found = allDirs.filter(d => inScope(d.path) && D.some(k => lc(baseName(d.path)).includes(lc(k))));
      lastShownDirs = found;
      const pd = pageSlice(found.length, pageD); pageD = pd.page;
      stat.push('<span><b>' + num(found.length) + '</b>' + esc(s.sDirs) + '</span>');
      html += '<h3 class="sec-h" id="secDirs">' + esc(s.dirsH) + '</h3>';
      if (!found.length) html += '<div class="empty">' + esc(s.noDirs) + '</div>';
      else html += '<ul class="dirs">' + found.slice(pd.a, pd.b).map((d, i) => { const k = pd.a + i;
        const n = all.filter(x => x.path.startsWith(d.path + '/')).length, dir = d.path.slice(0, d.path.length - baseName(d.path).length);
        return '<li><span class="path">📁 ' + esc(dir) + '<strong>' + hlPlain(baseName(d.path), D) + '</strong></span><span class="badge">' + esc(s.inDir(n)) + '</span>' +
          '<button type="button" class="btn" data-act="here" data-k="' + k + '">' + esc(s.here) + '</button>' +
          (NATIVE && d.abs ? '<button type="button" class="btn" data-act="opendir" data-k="' + k + '">' + esc(s.openDir) + '</button>' : '') + '</li>';
      }).join('') + '</ul>' + pager('d', pd, found.length);
      if (T.length || DF.length || !D.length) html += '<h3 class="sec-h" id="secFiles">' + esc(s.filesH) + '</h3>';
    }

    const nativeBtns = (d, k) => NATIVE && d.abs ? '<div class="fact"><button type="button" class="btn" data-act="open" data-k="' + k + '">' + esc(s.open) + '</button><button type="button" class="btn" data-act="reveal" data-k="' + k + '">' + esc(s.reveal) + '</button></div>' : '';
    const badges = d => (d.bin ? ' <span class="badge">' + esc(s.bin) + '</span>' : '') + (d.big ? ' <span class="badge">' + esc(s.big) + '</span>' : '') + (d.mem ? ' <span class="badge">' + esc(s.mem) + '</span>' : '');
    const neg = N.map(mk), test = (r, str) => { r.lastIndex = 0; return r.test(str); };
    docs = docs.filter(d => !neg.some(r => (d.text !== null && test(r, d.text)) || ((inName || d.text === null) && test(r, baseName(d.path)))));

    if (!T.length) {
      // Keine Suchbegriffe: alle Dateien im Bereich auflisten (z. B. alle .exe-Dateien)
      lastFound = docs.map(d => ({ d }));
      lastList = docs.map(d => d.abs || d.path);
      if (!D.length || DF.length) {
        stat.push('<span><b>' + num(docs.length) + '</b>' + esc(s.sList) + '</span>');
        if (sample) html += '<div class="more">' + s.enterSample + '</div>';
        const pf = pageSlice(docs.length, pageF); pageF = pf.page;
        html += !docs.length ? '<div class="empty">' + esc(s.noFiles) + '</div>' :
          pager('f', pf, docs.length) +
          '<ul class="flist">' + docs.slice(pf.a, pf.b).map((d, i) => '<li><span class="path">' + esc(d.path) + '</span>' + badges(d) + nativeBtns(d, pf.a + i).replace('class="fact"', 'class="fact" style="padding:0"') + '</li>').join('') + '</ul>' +
          pager('f', pf, docs.length);
      } else if (sample) html += '<div class="more">' + s.enterSample + '</div>';
      $('stat').innerHTML = stat.join(''); $('out').innerHTML = html; return;
    }

    const res = T.map(mk), any = new RegExp(T.map(x => b + reEsc(x) + e).join('|'), fl);
    const found = []; let total = 0;
    for (const d of docs) {
      const name = baseName(d.path), nameAlso = inName || d.text === null;
      const counts = res.map(r => (d.text !== null ? (d.text.match(r) || []).length : 0) + (nameAlso ? (name.match(r) || []).length : 0));
      if (!(and ? counts.every(c => c > 0) : counts.some(c => c > 0))) continue;
      const lines = d.text !== null ? d.text.split(/\r\n|\r|\n/) : [], hits = [];
      for (let i = 0; i < lines.length; i++) { any.lastIndex = 0; if (any.test(lines[i])) hits.push(i); }
      const sum = counts.reduce((a, c) => a + c, 0); total += sum;
      found.push({ d, counts, hits, lines, sum });
    }
    found.sort((a, c) => c.counts.filter(Boolean).length - a.counts.filter(Boolean).length || c.sum - a.sum || collator.compare(a.d.path, c.d.path));
    lastFound = found; lastList = found.map(f => f.d.abs || f.d.path);
    stat.push('<span><b>' + num(found.length) + '</b>' + esc(s.sFiles) + '</span><span><b>' + num(total) + '</b>' + esc(s.sHits) + '</span><span><b>' + num(docs.length) + '</b>' + esc(s.sScanned) + '</span>');
    $('stat').innerHTML = stat.join('');
    if (!found.length) { $('out').innerHTML = html + '<div class="empty">' + esc(and && T.length > 1 ? s.noneAnd : s.none) + '</div>'; return; }
    const hl = str => { let o = '', p = 0, m; any.lastIndex = 0; while ((m = any.exec(str))) { if (!m[0].length) { any.lastIndex++; continue; } o += esc(str.slice(p, m.index)) + '<mark>' + esc(m[0]) + '</mark>'; p = m.index + m[0].length; } return o + esc(str.slice(p)); };
    const clip = str => str.length > 400 ? str.slice(0, 400) + ' …' : str;
    const pathHtml = d => { const n = baseName(d.path), dir = d.path.slice(0, d.path.length - n.length); return esc(dir) + (inName || d.text === null ? hl(n) : esc(n)); };
    const pf = pageSlice(found.length, pageF); pageF = pf.page;
    html += pager('f', pf, found.length) + found.slice(pf.a, pf.b).map((f, i) => { const k = pf.a + i; return (
      '<details class="file"' + (i < 5 ? ' open' : '') + '><summary><span class="path">' + pathHtml(f.d) + badges(f.d) + '</span><span class="cnt">' + esc(s.hitsLines(f.sum, f.hits.length)) + '</span></summary>' +
      nativeBtns(f.d, k) +
      '<div class="tags">' + T.map((x, i) => '<span class="tag">' + esc(x) + ': ' + f.counts[i] + '</span>').join('') + '</div>' +
      (f.hits.length ? '<div class="hits">' + f.hits.slice(0, SHOW).map(i => '<div class="hit"><span class="ln">' + (i + 1) + '</span><span class="tx">' + hl(clip(f.lines[i])) + '</span></div>').join('') +
        (f.hits.length > SHOW ? '<div class="more">' + esc(s.moreLines(f.hits.length - SHOW)) + '</div>' : '') + '</div>'
        : '<div class="more" style="margin-left:24px">' + esc(f.d.lo ? s.loOnly : f.d.bin ? s.binOnly : f.d.big ? s.bigOnly : f.d.mem ? s.memOnly : s.nameOnly) + '</div>') +
      '</details>'); }).join('') + pager('f', pf, found.length);
    $('out').innerHTML = html;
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
  $('openAll').addEventListener('click', () => { const ds = [...document.querySelectorAll('.file')], open = ds.some(d => !d.open); ds.forEach(d => d.open = open); $('openAll').textContent = open ? t().closeAll : t().openAll; });
  $('copy').addEventListener('click', async () => { const b = $('copy'); try { await navigator.clipboard.writeText(lastList.join('\n')); b.textContent = t().copied; } catch (e) { b.textContent = t().copyFail; } setTimeout(() => b.textContent = t().copy, 1600); });
  $('print').addEventListener('click', () => { document.querySelectorAll('.file').forEach(d => d.open = true); window.print(); });
  document.addEventListener('click', e => {
    const btn = e.target.closest && e.target.closest('button[data-act]'); if (!btn) return;
    const act = btn.dataset.act, k = +btn.dataset.k;
    if (act === 'page') { goPage(btn.dataset.sec, +btn.dataset.p); return; }
    if (act === 'unscope') { scope = ''; run(); return; }
    if (act === 'here') { const d = lastShownDirs[k]; if (d) { scope = d.path; $('dq').value = ''; run(); $('resH').scrollIntoView({ block: 'start' }); } return; }
    if (act === 'opendir') { const d = lastShownDirs[k]; if (d && d.abs) NATIVE.openPath(d.abs); return; }
    const f = lastFound[k]; if (!f || !f.d.abs || !NATIVE) return;
    if (act === 'open') NATIVE.openPath(f.d.abs); else if (act === 'reveal') NATIVE.showInFolder(f.d.abs);
  });

  // Seiten: direkt eine Seitenzahl eingeben, Einträge pro Seite
  $('out').addEventListener('change', e => {
    const el = e.target;
    if (el.classList.contains('pgin')) goPage(el.dataset.sec, Math.round(+el.value) || 1);
    else if (el.classList.contains('pgsel')) { PS = +el.value; try { localStorage.setItem(PS_KEY, PS); } catch (x) {} run(); }
  });
  $('out').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.classList.contains('pgin')) { e.preventDefault(); e.target.blur(); } });

  // Nur Dateien auflisten (Inhalt nicht lesen)
  $('listOnly').addEventListener('change', () => { try { localStorage.setItem(LO_KEY, $('listOnly').checked ? '1' : ''); } catch (e) {} reload(); });

  // Ordner ausschließen
  function exChanged() { try { localStorage.setItem(EX_KEY, $('ex').value); } catch (e) {} reload(); }
  $('ex').addEventListener('change', exChanged);
  $('ex').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); exChanged(); } });

  // Alle Eingaben zurücksetzen (mit Rückgängig). Geladene Dateien, Ordnerpfad und Einstellungen bleiben.
  const FIELDS = ['q', 'nq', 'dq', 'dfq', 'extIn', 'ex'], CHECKS = ['cs', 'ww', 'fn', 'listOnly'];
  const snapshot = () => ({ v: FIELDS.map(id => $(id).value), c: CHECKS.map(id => $(id).checked), mode: $('mode').value, scope });
  function applySnap(o) {
    const before = $('extIn').value + '|' + $('ex').value + '|' + $('listOnly').checked;
    FIELDS.forEach((id, i) => $(id).value = o.v[i]); CHECKS.forEach((id, i) => $(id).checked = o.c[i]); $('mode').value = o.mode; scope = o.scope;
    syncPreset();
    try { localStorage.setItem(EXT_KEY, $('extIn').value); localStorage.setItem(EX_KEY, $('ex').value); localStorage.setItem(LO_KEY, $('listOnly').checked ? '1' : ''); } catch (e) {}
    if (before !== $('extIn').value + '|' + $('ex').value + '|' + $('listOnly').checked) reload(); else run();
  }
  function resetMsg(text, withUndo) {
    const m = $('resetMsg');
    m.innerHTML = esc(text) + (withUndo ? ' <button type="button" class="btn" id="undo">' + esc(t().undo) + '</button>' : '');
    clearTimeout(resetMsg.t); resetMsg.t = setTimeout(() => { m.textContent = ''; }, 30000);
    if (withUndo) $('undo').addEventListener('click', () => { if (undoSnap) { applySnap(undoSnap); undoSnap = null; resetMsg(t().undone, false); } });
  }
  $('reset').addEventListener('click', () => {
    undoSnap = snapshot();
    applySnap({ v: ['', '', '', '', '.txt', DEFAULT_EX], c: [false, false, false, false], mode: 'and', scope: '' });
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
    $('nativeRow').hidden = false; $('pathH').hidden = false; $('webDir').hidden = true;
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
