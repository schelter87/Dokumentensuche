/*
 * Dokumentensuche – gemeinsamer Code für index.html und about.html:
 *   1. Einstellungen (Farbmodus, Zoom, Akzentfarbe, Rahmenfarbe, Rahmenstärke, Schrift)
 *      werden sofort beim Laden angewendet (kein Aufblitzen) und im Browser gespeichert.
 *   2. Sprache (de, de-einfach, en) – gemeinsam für alle Seiten.
 *   3. Dialog „Einstellungen“ und Dialog „Feedback“ (öffnet ein vorausgefülltes GitHub-Issue).
 *   4. Fehlerbericht: Fehler und nicht abgeschlossene Einlese-Vorgänge (z. B. nach einem Absturz)
 *      werden im Browser mitgeschrieben; Hinweisleiste, Bericht anzeigen/kopieren/als Feedback melden.
 *      In den Programmen zusätzlich Protokolldatei (window.dsNative.log / logPath / openLog).
 *   5. Service Worker (offline / App-Installation), nur über http(s).
 *
 * Bei jeder Änderung VERSION hier und in sw.js gleich hochzählen (siehe CLAUDE.md).
 */
(function () {
  'use strict';
  var VERSION = 'v10';
  var REPO = 'https://github.com/schelter87/Dokumentensuche';
  var KEY = 'dokumentensuche-settings', LANG_KEY = 'dokumentensuche-lang';
  var root = document.documentElement;

  function get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function put(k, v) { try { localStorage.setItem(k, v); } catch (e) {} }
  function del(k) { try { localStorage.removeItem(k); } catch (e) {} }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  /* ---------- Fehler mitschreiben (so früh wie möglich, damit auch Startfehler erfasst werden) ---------- */
  var LOG_KEY = 'dokumentensuche-log', JOB_KEY = 'dokumentensuche-job', MAX_LOG = 30, pendingBar = null;
  function readLog() { try { return JSON.parse(get(LOG_KEY)) || []; } catch (e) { return []; } }
  // Eigene Pfade und Benutzernamen aus Fehlermeldungen entfernen, bevor sie gespeichert oder geteilt werden
  function scrub(x) {
    return String(x == null ? '' : x)
      .replace(/(?:file:\/\/\/?|https?:\/\/[^\/\s)]+\/)[^\s)]*?\/(?=(?:assets\/|index\.html|about\.html))/g, '')
      .replace(/([A-Za-z]:\\Users\\)[^\\\s]+/g, '$1…').replace(/(\/(?:home|Users)\/)[^\/\s]+/g, '$1…');
  }
  function addLog(kind, msg, detail) {
    var l = readLog();
    l.push({ t: Date.now(), v: VERSION, page: (location.pathname.split('/').pop() || 'index.html'), kind: kind, msg: scrub(msg).slice(0, 600), detail: scrub(detail || '').slice(0, 2500) });
    while (l.length > MAX_LOG) l.shift();
    put(LOG_KEY, JSON.stringify(l));
    if (window.dsNative && window.dsNative.log) { try { window.dsNative.log('[' + kind + '] ' + msg + (detail ? '\n' + detail : '')); } catch (e) {} }
    showBar(kind === 'job' ? 'job' : 'error');
  }
  window.addEventListener('error', function (e) {
    if (!e || (!e.message && !e.error)) return; // z. B. ein Bild, das nicht lädt
    addLog('error', e.message || String(e.error), (e.error && e.error.stack) || ((e.filename || '') + ':' + (e.lineno || '') + ':' + (e.colno || '')));
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e && e.reason; addLog('error', (r && (r.message || String(r))) || 'Unhandled promise rejection', r && r.stack);
  });

  /* ---------- 1. Einstellungen ---------- */
  var FONTS = {
    system: 'var(--font-system)',
    arial: 'Arial, Helvetica, sans-serif',
    verdana: 'Verdana, Geneva, Tahoma, sans-serif',
    tahoma: 'Tahoma, Verdana, sans-serif',
    georgia: 'Georgia, "Times New Roman", serif',
    times: '"Times New Roman", Times, serif',
    comic: '"Comic Sans MS", "Comic Neue", "Chalkboard SE", cursive',
    mono: 'Consolas, "Cascadia Mono", Menlo, monospace'
  };
  var ACCENTS = ['#2563eb', '#0f766e', '#15803d', '#7c3aed', '#c026d3', '#c2410c', '#b91c1c', '#334155'];
  var BORDERS = ['', '#d5d9e0', '#94a3b8', '#475569', '#000000', '#2563eb', '#c2410c'];
  var DEFAULTS = { theme: 'auto', zoom: 100, accent: '#2563eb', border: '', bw: 1, font: 'system' };

  function load() {
    var s = {}, raw = get(KEY);
    try { s = JSON.parse(raw) || {}; } catch (e) { s = {}; }
    var o = {};
    Object.keys(DEFAULTS).forEach(function (k) { o[k] = s[k] !== undefined ? s[k] : DEFAULTS[k]; });
    if (['auto', 'light', 'dark', 'contrast'].indexOf(o.theme) < 0) o.theme = 'auto';
    o.zoom = Math.min(200, Math.max(70, +o.zoom || 100));
    o.bw = Math.min(4, Math.max(1, +o.bw || 1));
    if (!/^#[0-9a-f]{6}$/i.test(o.accent)) o.accent = DEFAULTS.accent;
    if (o.border && !/^#[0-9a-f]{6}$/i.test(o.border)) o.border = '';
    if (!FONTS[o.font]) o.font = 'system';
    return o;
  }
  function lum(hex) {
    var c = [1, 3, 5].map(function (i) { var v = parseInt(hex.substr(i, 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  var S = load();
  function apply() {
    if (S.theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', S.theme);
    var st = root.style;
    st.setProperty('--font-system', '"Segoe UI", system-ui, -apple-system, "Helvetica Neue", Arial, sans-serif');
    st.setProperty('--font', FONTS[S.font]);
    st.setProperty('--accent', S.accent);
    st.setProperty('--on-accent', lum(S.accent) > 0.4 ? '#000000' : '#ffffff');
    st.setProperty('--bw', S.bw + 'px');
    if (S.border) { st.setProperty('--border', S.border); st.setProperty('--input-border', S.border); }
    else { st.removeProperty('--border'); st.removeProperty('--input-border'); }
    st.zoom = S.zoom === 100 ? '' : (S.zoom / 100);
    st.setProperty('--z', S.zoom / 100);
  }
  function save() { put(KEY, JSON.stringify(S)); apply(); }
  apply();
  window.addEventListener('storage', function (e) { if (e.key === KEY) { S = load(); apply(); } if (e.key === LANG_KEY) setLang(get(LANG_KEY) || 'de', true); });

  /* ---------- 2. Sprache ---------- */
  var LANGS = ['de', 'de-einfach', 'en'];
  function pickLang() {
    var q = new URLSearchParams(location.search).get('lang');
    if (LANGS.indexOf(q) >= 0) return q;
    var s = get(LANG_KEY);
    if (LANGS.indexOf(s) >= 0) return s;
    return /^de\b/i.test(navigator.language || 'de') ? 'de' : 'en';
  }
  var LANG = pickLang(), listeners = [];
  function setLang(l, fromStorage) {
    if (LANGS.indexOf(l) < 0) l = 'de';
    LANG = l;
    if (!fromStorage) put(LANG_KEY, l);
    root.lang = l === 'en' ? 'en' : 'de';
    var u = new URL(location.href);
    if (u.searchParams.get('lang') !== null && u.searchParams.get('lang') !== l) { u.searchParams.set('lang', l); history.replaceState(null, '', u); }
    listeners.forEach(function (f) { f(l); });
    buildDialogs();
  }
  root.lang = LANG === 'en' ? 'en' : 'de';

  /* ---------- Texte der Dialoge ---------- */
  var T = {
    de: {
      settings: 'Einstellungen', close: 'Schließen', reset: 'Alles zurücksetzen', done: 'Fertig',
      theme: 'Farbmodus', themes: { auto: 'Automatisch', light: 'Hell', dark: 'Dunkel', contrast: 'Hoher Kontrast' },
      themeHint: '„Automatisch“ folgt der Einstellung deines Geräts.',
      zoom: 'Zoom (Größe der ganzen Seite)', zoomOut: 'Kleiner', zoomIn: 'Größer',
      accent: 'Akzentfarbe (Knöpfe, Links, Markierungen)', own: 'Eigene Farbe',
      border: 'Rahmenfarbe', borderAuto: 'Standard', bw: 'Rahmenstärke',
      font: 'Schriftart', fonts: { system: 'System (Standard)', arial: 'Arial', verdana: 'Verdana (gut lesbar)', tahoma: 'Tahoma', georgia: 'Georgia (Serifen)', times: 'Times New Roman', comic: 'Comic Sans', mono: 'Monospace (Schreibmaschine)' },
      fontHint: 'Es werden nur Schriften genutzt, die auf deinem Gerät schon vorhanden sind. Fehlt eine, nimmt der Browser eine ähnliche.',
      preview: 'Vorschau', previewText: 'So sieht ein <mark>Treffer</mark> in deinem Text aus.',
      saved: 'Gespeichert – gilt auf allen Seiten der Dokumentensuche.', resetDone: 'Alle Einstellungen zurückgesetzt.',
      fb: 'Feedback geben',
      fbNote: 'Zum Absenden brauchst du ein kostenloses GitHub-Konto. Issues sind öffentlich sichtbar – schreib keine persönlichen Daten und keine Inhalte deiner Dateien hinein. Es wird nichts automatisch gesendet.',
      type: 'Art', types: { bug: '🐞 Fehler', idea: '💡 Idee', a11y: '♿ Barrierefreiheit', question: '❓ Frage', praise: '🎉 Lob' },
      title: 'Titel', titleHint: 'Kurz, worum es geht.', text: 'Beschreibung',
      hints: { bug: 'Was hast du gemacht, was ist passiert, was hättest du erwartet?', idea: 'Was soll die Dokumentensuche können? Wofür brauchst du es?', a11y: 'Was ist schwierig? Wo genau? Welches Hilfsmittel (Screenreader, Tastatur, Zoom …)?', question: 'Was möchtest du wissen?', praise: 'Was gefällt dir?' },
      sys: 'Technische Infos anhängen', sysHint: 'Version, Seite, Browser/Gerät, Fenstergröße, Farbmodus und Zoom. Nie dabei: Suchbegriffe, Dateinamen oder Dateiinhalte.',
      pre: 'Vorschau', gh: 'Auf GitHub öffnen', copy: 'Text kopieren', copied: 'Text kopiert.', copyFail: 'Kopieren hat nicht geklappt – markiere den Text in der Vorschau.',
      opened: 'GitHub wurde in einem neuen Tab geöffnet.', needTitle: 'Bitte gib einen Titel ein.', cut: '\n\n[gekürzt – vollständiger Text über „Text kopieren“]',
      tech: 'Technische Infos', art: 'Art', noText: '(keine Beschreibung)',
      t: { ver: 'Web-Version', page: 'Seite', ua: 'Browser/Gerät', win: 'Fenster', theme: 'Farbmodus', zoom: 'Zoom' },
      barError: 'Es ist ein Fehler aufgetreten.', barJob: 'Das letzte Einlesen wurde nicht abgeschlossen – vermutlich wurde die Seite bzw. das Programm geschlossen oder ist abgestürzt (häufigste Ursache: zu wenig Arbeitsspeicher bei sehr vielen Dateien).',
      showReport: 'Fehlerbericht anzeigen', hide: 'Ausblenden', repTitle: 'Fehlerbericht',
      repIntro: 'Hier steht, was zuletzt schiefgegangen ist. Den Bericht kannst du kopieren oder direkt als Feedback melden. Er enthält keine Suchbegriffe, Dateinamen oder Dateiinhalte; Benutzernamen in Pfaden werden durch … ersetzt.',
      repCopy: 'Bericht kopieren', repFeedback: 'Als Feedback melden', repLog: 'Protokolldatei öffnen', repClear: 'Bericht löschen', repCleared: 'Bericht gelöscht.',
      repEmpty: 'Keine Einträge – bisher ist kein Fehler aufgetreten.', repLogFile: 'Protokolldatei des Programms', fbAttach: 'Fehlerbericht anhängen', fbAttached: 'Fehlerbericht angehängt.',
      repFbTitle: 'Fehler/Absturz: ', repFbText: 'Was hast du gerade gemacht? (z. B. welcher Ordner bzw. wie viele Dateien, Netzlaufwerk ja/nein)\n\n',
      r: { head: 'Dokumentensuche – Fehlerbericht', made: 'Erstellt', prog: 'Programm', mem: 'Arbeitsspeicher des Geräts (ungefähr)', js: 'Speicher der Seite', entries: 'Einträge (neueste zuerst)', job: 'Abbruch', error: 'Fehler', native: 'Programm-Fehler' },
      jobDetail: function (j) { return 'Schritt ' + (j.phase === 'read' ? '2 von 2 (Dateien lesen)' : '1 von 2 (Ordner auflisten)') + ' · ' + (j.phase === 'read' ? j.a + ' von ' + j.b + ' Dateien gelesen' : j.a + ' Dateien und ' + j.b + ' Ordner gefunden') + ' · Laufzeit ' + j.el + ' · ' + (j.kind === 'native' ? 'Programm' : 'Browser'); },
      jobMsg: 'Das letzte Einlesen wurde nicht abgeschlossen.'
    },
    en: {
      settings: 'Settings', close: 'Close', reset: 'Reset everything', done: 'Done',
      theme: 'Colour mode', themes: { auto: 'Automatic', light: 'Light', dark: 'Dark', contrast: 'High contrast' },
      themeHint: '“Automatic” follows your device setting.',
      zoom: 'Zoom (size of the whole page)', zoomOut: 'Smaller', zoomIn: 'Larger',
      accent: 'Accent colour (buttons, links, highlights)', own: 'Custom colour',
      border: 'Border colour', borderAuto: 'Default', bw: 'Border width',
      font: 'Font', fonts: { system: 'System (default)', arial: 'Arial', verdana: 'Verdana (easy to read)', tahoma: 'Tahoma', georgia: 'Georgia (serif)', times: 'Times New Roman', comic: 'Comic Sans', mono: 'Monospace (typewriter)' },
      fontHint: 'Only fonts already installed on your device are used. If one is missing, the browser picks a similar one.',
      preview: 'Preview', previewText: 'This is how a <mark>match</mark> in your text looks.',
      saved: 'Saved – applies to all Document Search pages.', resetDone: 'All settings have been reset.',
      fb: 'Send feedback',
      fbNote: 'You need a free GitHub account to submit. Issues are public – do not include personal data or the contents of your files. Nothing is sent automatically.',
      type: 'Type', types: { bug: '🐞 Bug', idea: '💡 Idea', a11y: '♿ Accessibility', question: '❓ Question', praise: '🎉 Praise' },
      title: 'Title', titleHint: 'Briefly, what is it about?', text: 'Description',
      hints: { bug: 'What did you do, what happened, what did you expect?', idea: 'What should Document Search be able to do? What do you need it for?', a11y: 'What is difficult? Where exactly? Which assistive technology (screen reader, keyboard, zoom …)?', question: 'What would you like to know?', praise: 'What do you like?' },
      sys: 'Attach technical info', sysHint: 'Version, page, browser/device, window size, colour mode and zoom. Never included: search terms, file names or file contents.',
      pre: 'Preview', gh: 'Open on GitHub', copy: 'Copy text', copied: 'Text copied.', copyFail: 'Copying failed – select the text in the preview.',
      opened: 'GitHub was opened in a new tab.', needTitle: 'Please enter a title.', cut: '\n\n[shortened – full text via “Copy text”]',
      tech: 'Technical info', art: 'Type', noText: '(no description)',
      t: { ver: 'Web version', page: 'Page', ua: 'Browser/device', win: 'Window', theme: 'Colour mode', zoom: 'Zoom' },
      barError: 'An error has occurred.', barJob: 'The last loading did not finish – the page or program was probably closed or crashed (most common cause: not enough memory with very many files).',
      showReport: 'Show error report', hide: 'Hide', repTitle: 'Error report',
      repIntro: 'This shows what went wrong recently. You can copy the report or send it directly as feedback. It contains no search terms, file names or file contents; user names in paths are replaced with ….',
      repCopy: 'Copy report', repFeedback: 'Report as feedback', repLog: 'Open log file', repClear: 'Delete report', repCleared: 'Report deleted.',
      repEmpty: 'No entries – no error has occurred so far.', repLogFile: 'Program log file', fbAttach: 'Attach error report', fbAttached: 'Error report attached.',
      repFbTitle: 'Error/crash: ', repFbText: 'What were you doing? (e.g. which folder or how many files, network drive yes/no)\n\n',
      r: { head: 'Document Search – error report', made: 'Created', prog: 'Program', mem: 'Device memory (approx.)', js: 'Page memory', entries: 'Entries (newest first)', job: 'Aborted', error: 'Error', native: 'Program error' },
      jobDetail: function (j) { return 'Step ' + (j.phase === 'read' ? '2 of 2 (reading files)' : '1 of 2 (listing folders)') + ' · ' + (j.phase === 'read' ? j.a + ' of ' + j.b + ' files read' : j.a + ' files and ' + j.b + ' folders found') + ' · running time ' + j.el + ' · ' + (j.kind === 'native' ? 'program' : 'browser'); },
      jobMsg: 'The last loading did not finish.'
    }
  };
  function tt() { return T[LANG === 'en' ? 'en' : 'de']; }

  /* ---------- 3a. Dialog Einstellungen ---------- */
  var setDlg, fbDlg, fb = { type: 'bug', title: '', text: '', sys: false };
  function swatchRow(name, list, cur, labelAuto) {
    return list.map(function (c) {
      var lbl = c || labelAuto;
      return '<button type="button" class="swatch" data-' + name + '="' + c + '" aria-pressed="' + (c === cur) + '" aria-label="' + esc(lbl) + '" title="' + esc(lbl) + '" style="background:' + (c || 'linear-gradient(135deg,#d5d9e0 50%,#2f3846 50%)') + '"></button>';
    }).join('');
  }
  function buildSettings() {
    var s = tt();
    if (!setDlg) { setDlg = document.createElement('dialog'); setDlg.id = 'dlgSettings'; setDlg.setAttribute('aria-labelledby', 'setHead'); document.body.appendChild(setDlg); }
    setDlg.innerHTML =
      '<div class="dlg-head"><h2 id="setHead">⚙️ ' + esc(s.settings) + '</h2><button type="button" class="dlg-x" data-close aria-label="' + esc(s.close) + '">×</button></div>' +
      '<div class="dlg-body">' +
      '<div class="field" role="radiogroup" aria-labelledby="setThemeL"><span class="lb" id="setThemeL">' + esc(s.theme) + '</span><p class="hint">' + esc(s.themeHint) + '</p><div class="switch">' +
        ['auto', 'light', 'dark', 'contrast'].map(function (v) { return '<label><input type="radio" name="setTheme" value="' + v + '"' + (S.theme === v ? ' checked' : '') + '><span>' + esc(s.themes[v]) + '</span></label>'; }).join('') + '</div></div>' +
      '<div class="field"><label class="lb" for="setZoom">' + esc(s.zoom) + '</label><div class="zoom-row">' +
        '<button type="button" class="btn" id="setZoomOut" aria-label="' + esc(s.zoomOut) + '">−</button>' +
        '<input type="range" id="setZoom" min="70" max="200" step="10" value="' + S.zoom + '">' +
        '<button type="button" class="btn" id="setZoomIn" aria-label="' + esc(s.zoomIn) + '">+</button>' +
        '<output id="setZoomOut2" for="setZoom">' + S.zoom + ' %</output></div></div>' +
      '<div class="field"><span class="lb" id="setAccL">' + esc(s.accent) + '</span><div class="swatches" role="group" aria-labelledby="setAccL">' + swatchRow('accent', ACCENTS, S.accent) +
        '<label class="chk"><input type="color" id="setAccC" value="' + S.accent + '"> ' + esc(s.own) + '</label></div></div>' +
      '<div class="field"><span class="lb" id="setBrdL">' + esc(s.border) + '</span><div class="swatches" role="group" aria-labelledby="setBrdL">' + swatchRow('border', BORDERS, S.border, s.borderAuto) +
        '<label class="chk"><input type="color" id="setBrdC" value="' + (S.border || '#94a3b8') + '"> ' + esc(s.own) + '</label></div></div>' +
      '<div class="field"><label class="lb" for="setBw">' + esc(s.bw) + '</label><div class="zoom-row"><input type="range" id="setBw" min="1" max="4" step="1" value="' + S.bw + '"><output for="setBw" id="setBwO">' + S.bw + ' px</output></div></div>' +
      '<div class="field"><label class="lb" for="setFont">' + esc(s.font) + '</label><p class="hint" id="setFontH">' + esc(s.fontHint) + '</p><select id="setFont" aria-describedby="setFontH">' +
        Object.keys(FONTS).map(function (k) { return '<option value="' + k + '"' + (S.font === k ? ' selected' : '') + ' style="font-family:' + esc(FONTS[k].replace('var(--font-system)', 'system-ui')) + '">' + esc(s.fonts[k]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><span class="lb">' + esc(s.preview) + '</span><div class="preview">' + s.previewText + ' <button type="button" class="btn pri" tabindex="-1" aria-hidden="true">OK</button></div></div>' +
      '</div>' +
      '<p class="status" id="setStatus" role="status" aria-live="polite"></p>' +
      '<div class="dlg-foot"><button type="button" class="btn" id="setReset">' + esc(s.reset) + '</button><button type="button" class="btn pri" data-close>' + esc(s.done) + '</button></div>';
    wireSettings();
  }
  function wireSettings() {
    var q = function (sel) { return setDlg.querySelector(sel); }, s = tt();
    function status(m) { q('#setStatus').textContent = m; }
    function mark() {
      setDlg.querySelectorAll('[data-accent]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-accent') === S.accent); });
      setDlg.querySelectorAll('[data-border]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-border') === S.border); });
    }
    function setZoom(z) { S.zoom = Math.min(200, Math.max(70, z)); q('#setZoom').value = S.zoom; q('#setZoomOut2').textContent = S.zoom + ' %'; save(); status(s.saved); }
    setDlg.querySelectorAll('input[name=setTheme]').forEach(function (r) { r.addEventListener('change', function () { S.theme = r.value; save(); status(s.saved); }); });
    q('#setZoom').addEventListener('input', function () { setZoom(+this.value); });
    q('#setZoomOut').addEventListener('click', function () { setZoom(S.zoom - 10); });
    q('#setZoomIn').addEventListener('click', function () { setZoom(S.zoom + 10); });
    setDlg.querySelectorAll('[data-accent]').forEach(function (b) { b.addEventListener('click', function () { S.accent = b.getAttribute('data-accent'); q('#setAccC').value = S.accent; save(); mark(); status(s.saved); }); });
    setDlg.querySelectorAll('[data-border]').forEach(function (b) { b.addEventListener('click', function () { S.border = b.getAttribute('data-border'); save(); mark(); status(s.saved); }); });
    q('#setAccC').addEventListener('input', function () { S.accent = this.value; save(); mark(); });
    q('#setBrdC').addEventListener('input', function () { S.border = this.value; save(); mark(); });
    q('#setBw').addEventListener('input', function () { S.bw = +this.value; q('#setBwO').textContent = S.bw + ' px'; save(); });
    q('#setFont').addEventListener('change', function () { S.font = this.value; save(); status(s.saved); });
    q('#setReset').addEventListener('click', function () { S = load(); Object.keys(DEFAULTS).forEach(function (k) { S[k] = DEFAULTS[k]; }); del(KEY); apply(); buildSettings(); setDlg.querySelector('#setStatus').textContent = tt().resetDone; });
    wireClose(setDlg);
  }

  /* ---------- 3b. Dialog Feedback ---------- */
  var NEW_ISSUE = REPO + '/issues/new', MAX_URL = 7000;
  function techLines() {
    var s = tt().t, th = S.theme, dark = th === 'dark' || (th === 'auto' && window.matchMedia && matchMedia('(prefers-color-scheme: dark)').matches);
    return [
      '- ' + s.ver + ': ' + VERSION,
      '- ' + s.page + ': ' + (location.pathname.split('/').pop() || 'index.html') + ' (' + LANG + ')',
      '- ' + s.ua + ': ' + navigator.userAgent,
      '- ' + s.win + ': ' + window.innerWidth + ' × ' + window.innerHeight,
      '- ' + s.theme + ': ' + th + (th === 'auto' ? ' (' + (dark ? 'dark' : 'light') + ')' : ''),
      '- ' + s.zoom + ': ' + S.zoom + ' %'
    ].join('\n');
  }
  function fbText() {
    var s = tt(), out = fb.title.trim() + '\n\n' + s.art + ': ' + s.types[fb.type] + '\n\n' + (fb.text.trim() || s.noText) + '\n';
    if (fb.sys) out += '\n---\n' + s.tech + ':\n' + techLines() + '\n';
    return out;
  }
  function fbUrl() {
    var s = tt(), tech = fb.sys ? techLines() : '', inDesc = fb.type === 'praise';
    function url(d) {
      var p = new URLSearchParams();
      p.set('template', fb.type + '.yml'); p.set('title', fb.title.trim().slice(0, 256));
      p.set('description', inDesc && tech ? (d ? d + '\n\n' : '') + s.tech + ':\n' + tech : d);
      if (tech && !inDesc) p.set('technical', tech);
      return NEW_ISSUE + '?' + p.toString();
    }
    var text = fb.text.trim(), u = url(text);
    if (u.length <= MAX_URL) return u;
    var c = Array.from(text), lo = 0, hi = c.length;
    while (lo < hi) { var m = (lo + hi + 1) >> 1; if (url(c.slice(0, m).join('') + s.cut).length <= MAX_URL) lo = m; else hi = m - 1; }
    return url(c.slice(0, lo).join('') + s.cut);
  }
  function buildFeedback() {
    var s = tt();
    if (!fbDlg) { fbDlg = document.createElement('dialog'); fbDlg.id = 'dlgFeedback'; fbDlg.setAttribute('aria-labelledby', 'fbHead'); document.body.appendChild(fbDlg); }
    fbDlg.innerHTML =
      '<div class="dlg-head"><h2 id="fbHead">💬 ' + esc(s.fb) + '</h2><button type="button" class="dlg-x" data-close aria-label="' + esc(s.close) + '">×</button></div>' +
      '<div class="dlg-body"><p class="note">' + esc(s.fbNote) + '</p>' +
      '<div class="field"><label class="lb" for="fbType">' + esc(s.type) + '</label><select id="fbType">' +
        Object.keys(s.types).map(function (k) { return '<option value="' + k + '"' + (fb.type === k ? ' selected' : '') + '>' + esc(s.types[k]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label class="lb" for="fbTitle">' + esc(s.title) + '</label><p class="hint" id="fbTitleH">' + esc(s.titleHint) + '</p><input type="text" id="fbTitle" style="width:100%" maxlength="256" autocomplete="off" aria-describedby="fbTitleH" value="' + esc(fb.title) + '"></div>' +
      '<div class="field"><label class="lb" for="fbText">' + esc(s.text) + '</label><p class="hint" id="fbTextH"></p><textarea id="fbText" rows="6" aria-describedby="fbTextH">' + esc(fb.text) + '</textarea></div>' +
      '<div class="field"><label class="chk"><input type="checkbox" id="fbSys" aria-describedby="fbSysH"' + (fb.sys ? ' checked' : '') + '> ' + esc(s.sys) + '</label><p class="hint" id="fbSysH">' + esc(s.sysHint) + '</p>' +
        (readLog().length ? '<button type="button" class="btn" id="fbAttach">📎 ' + esc(s.fbAttach) + '</button>' : '') + '</div>' +
      '<div class="field"><span class="lb" id="fbPreL">' + esc(s.pre) + '</span><pre class="fb-pre" id="fbPre" tabindex="0" role="region" aria-labelledby="fbPreL"></pre></div>' +
      '</div><p class="status" id="fbStatus" role="status" aria-live="polite"></p>' +
      '<div class="dlg-foot"><button type="button" class="btn" id="fbCopy">' + esc(s.copy) + '</button><button type="button" class="btn pri" id="fbGh">' + esc(s.gh) + ' ↗</button></div>';
    var q = function (sel) { return fbDlg.querySelector(sel); };
    function upd() { q('#fbTextH').textContent = tt().hints[fb.type]; q('#fbPre').textContent = fbText(); }
    q('#fbType').addEventListener('change', function () { fb.type = this.value; upd(); });
    q('#fbTitle').addEventListener('input', function () { fb.title = this.value; upd(); });
    q('#fbText').addEventListener('input', function () { fb.text = this.value; upd(); });
    q('#fbSys').addEventListener('change', function () { fb.sys = this.checked; upd(); });
    if (q('#fbAttach')) q('#fbAttach').addEventListener('click', function () {
      reportText().then(function (r) { fb.text = (fb.text.trim() ? fb.text.trim() + '\n\n' : '') + '```\n' + r + '\n```'; q('#fbText').value = fb.text; upd(); q('#fbStatus').textContent = tt().fbAttached; });
    });
    q('#fbGh').addEventListener('click', function () {
      if (!fb.title.trim()) { q('#fbStatus').textContent = tt().needTitle; q('#fbTitle').focus(); return; }
      window.open(fbUrl(), '_blank', 'noopener'); q('#fbStatus').textContent = tt().opened;
    });
    q('#fbCopy').addEventListener('click', function () {
      var st = q('#fbStatus');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(fbText()).then(function () { st.textContent = tt().copied; }, function () { st.textContent = tt().copyFail; });
      else st.textContent = tt().copyFail;
    });
    upd(); wireClose(fbDlg);
  }

  /* ---------- 3c. Fehlerbericht ---------- */
  var repDlg, bar;
  function two(n) { return (n < 10 ? '0' : '') + n; }
  function stamp(t) { var d = new Date(t); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + ' ' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); }
  function nativeInfo() {
    var n = window.dsNative;
    if (!n) return Promise.resolve({});
    return Promise.all([n.version ? n.version().catch(function () { return ''; }) : '', n.logPath ? n.logPath().catch(function () { return ''; }) : ''])
      .then(function (r) { return { kind: n.kind, version: r[0], logPath: r[1] }; });
  }
  function reportText() {
    var s = tt(), R = s.r;
    return nativeInfo().then(function (ni) {
      var lines = [R.head, '', '- ' + R.made + ': ' + stamp(Date.now())];
      lines.push(techLines());
      if (ni.kind) lines.push('- ' + R.prog + ': ' + ni.kind + ' ' + (ni.version || ''));
      if (navigator.deviceMemory) lines.push('- ' + R.mem + ': ' + navigator.deviceMemory + ' GB');
      if (performance && performance.memory) lines.push('- ' + R.js + ': ' + Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB / ' + Math.round(performance.memory.jsHeapSizeLimit / 1048576) + ' MB');
      lines.push('', R.entries + ':');
      var l = readLog().slice().reverse();
      if (!l.length) lines.push(s.repEmpty);
      l.forEach(function (e) {
        lines.push('[' + stamp(e.t) + '] ' + (R[e.kind] || e.kind) + ' (' + e.v + ', ' + e.page + '): ' + e.msg);
        if (e.detail) lines.push('    ' + e.detail.split('\n').slice(0, 12).join('\n    '));
      });
      return scrub(lines.join('\n'));
    });
  }
  function showBar(kind) {
    if (!document.body) { pendingBar = kind; return; }
    var s = tt();
    if (!bar) {
      bar = document.createElement('div'); bar.className = 'errbar no-print'; bar.setAttribute('role', 'alert');
      document.body.insertBefore(bar, document.body.firstChild);
    }
    bar.innerHTML = '<span>⚠ ' + esc(kind === 'job' ? s.barJob : s.barError) + '</span> <button type="button" class="btn" data-rep="show">' + esc(s.showReport) + '</button> <button type="button" class="btn" data-rep="hide">' + esc(s.hide) + '</button>';
    bar.hidden = false;
    bar.querySelector('[data-rep=show]').addEventListener('click', function () { openReport(this); });
    bar.querySelector('[data-rep=hide]').addEventListener('click', function () { bar.hidden = true; });
  }
  function openReport(opener) {
    var s = tt();
    if (!repDlg) { repDlg = document.createElement('dialog'); repDlg.id = 'dlgReport'; repDlg.setAttribute('aria-labelledby', 'repHead'); document.body.appendChild(repDlg); }
    var n = window.dsNative;
    repDlg.innerHTML =
      '<div class="dlg-head"><h2 id="repHead">🩺 ' + esc(s.repTitle) + '</h2><button type="button" class="dlg-x" data-close aria-label="' + esc(s.close) + '">×</button></div>' +
      '<div class="dlg-body"><p class="note">' + esc(s.repIntro) + '</p>' +
      '<p class="hint" id="repLogP" hidden>' + esc(s.repLogFile) + ': <code id="repLogPath"></code></p>' +
      '<pre class="fb-pre" id="repText" tabindex="0" style="max-height:340px" aria-label="' + esc(s.repTitle) + '"></pre></div>' +
      '<p class="status" id="repStatus" role="status" aria-live="polite"></p>' +
      '<div class="dlg-foot">' +
        (n && n.openLog ? '<button type="button" class="btn" id="repLog">' + esc(s.repLog) + '</button>' : '') +
        '<button type="button" class="btn" id="repClear">' + esc(s.repClear) + '</button>' +
        '<button type="button" class="btn" id="repCopy">' + esc(s.repCopy) + '</button>' +
        '<button type="button" class="btn pri" id="repFb">' + esc(s.repFeedback) + '</button></div>';
    var q = function (x) { return repDlg.querySelector(x); }, text = '';
    reportText().then(function (r) { text = r; q('#repText').textContent = r; });
    nativeInfo().then(function (ni) { if (ni.logPath) { q('#repLogP').hidden = false; q('#repLogPath').textContent = ni.logPath; } });
    q('#repCopy').addEventListener('click', function () {
      var st = q('#repStatus');
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(function () { st.textContent = tt().copied; }, function () { st.textContent = tt().copyFail; });
      else st.textContent = tt().copyFail;
    });
    q('#repClear').addEventListener('click', function () { del(LOG_KEY); text = ''; q('#repText').textContent = tt().repEmpty; q('#repStatus').textContent = tt().repCleared; if (bar) bar.hidden = true; });
    if (q('#repLog')) q('#repLog').addEventListener('click', function () { n.openLog(); });
    q('#repFb').addEventListener('click', function () {
      var l = readLog(), last = l.length ? l[l.length - 1].msg : '';
      fb.type = 'bug'; fb.title = (tt().repFbTitle + last).slice(0, 120); fb.text = tt().repFbText + '```\n' + text + '\n```'; fb.sys = false;
      repDlg.close(); buildFeedback(); open(fbDlg, opener);
    });
    wireClose(repDlg); open(repDlg, opener); q('#repCopy').focus(); // nicht „Bericht löschen“ vorauswählen
  }
  // Laufendes Einlesen merken (app.js). Bleibt der Eintrag nach einem Neustart stehen, wurde es nicht abgeschlossen.
  function jobMark(info) { info.hb = Date.now(); put(JOB_KEY, JSON.stringify(info)); }
  function jobClear() { del(JOB_KEY); }
  function checkJob() {
    var j; try { j = JSON.parse(get(JOB_KEY)); } catch (e) { j = null; }
    if (!j) return;
    // In den Programmen gibt es nur ein Fenster. Im Browser läuft das Einlesen vielleicht gerade in einem anderen Tab:
    // dann ist der Eintrag frisch (er wird jede Sekunde erneuert) – später noch einmal nachsehen.
    var age = Date.now() - (j.hb || 0);
    if (!window.dsNative && !window.__TAURI__ && age < 15000) { setTimeout(checkJob, 15500 - age); return; }
    jobClear();
    addLog('job', tt().jobMsg, tt().jobDetail(j));
  }

  function wireClose(d) {
    d.querySelectorAll('[data-close]').forEach(function (b) { b.addEventListener('click', function () { d.close(); }); });
    if (!d._wired) { d._wired = true; d.addEventListener('click', function (e) { if (e.target === d) d.close(); }); d.addEventListener('close', function () { if (d._opener) d._opener.focus(); }); }
  }
  function open(d, opener) { d._opener = opener; if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', ''); var f = d.querySelector('input,select,textarea,button:not(.dlg-x)'); if (f) f.focus(); }
  function buildDialogs() {
    if (!document.body) return;
    var so = setDlg && setDlg.open, fo = fbDlg && fbDlg.open;
    buildSettings(); buildFeedback();
    if (so) open(setDlg); if (fo) open(fbDlg);
  }

  document.addEventListener('DOMContentLoaded', function () {
    buildDialogs();
    if (pendingBar) showBar(pendingBar);
    checkJob();
    document.querySelectorAll('[data-open=report]').forEach(function (b) { b.addEventListener('click', function () { openReport(b); }); });
    document.querySelectorAll('[data-open=settings]').forEach(function (b) { b.addEventListener('click', function () { open(setDlg, b); }); });
    document.querySelectorAll('[data-open=feedback]').forEach(function (b) { b.addEventListener('click', function () { open(fbDlg, b); }); });
    document.querySelectorAll('.web-ver').forEach(function (v) { v.textContent = 'Web ' + VERSION; });
    // Tastenkürzel: Strg/⌘ + Plus/Minus/0 ändert nur den Browser-Zoom – deshalb hier Alt+Plus/Minus/0 für den Seiten-Zoom
    document.addEventListener('keydown', function (e) {
      if (!e.altKey || e.ctrlKey || e.metaKey) return;
      if (e.key === '+' || e.key === '=') { S.zoom = Math.min(200, S.zoom + 10); save(); e.preventDefault(); }
      else if (e.key === '-') { S.zoom = Math.max(70, S.zoom - 10); save(); e.preventDefault(); }
      else if (e.key === '0') { S.zoom = 100; save(); e.preventDefault(); }
      else return;
      if (setDlg) { var z = setDlg.querySelector('#setZoom'); if (z) { z.value = S.zoom; setDlg.querySelector('#setZoomOut2').textContent = S.zoom + ' %'; } }
    });
  });

  /* ---------- 5. Service Worker ---------- */
  // Nicht in den Desktop-Programmen (Electron: dsNative, Tauri: __TAURI__; Tauri unter Windows läuft über http://tauri.localhost)
  if (/^https?:$/.test(location.protocol) && 'serviceWorker' in navigator && !window.dsNative && !window.__TAURI__ && location.hostname !== 'tauri.localhost') {
    window.addEventListener('load', function () { navigator.serviceWorker.register('sw.js').catch(function () {}); });
  }

  window.DS = {
    VERSION: VERSION, REPO: REPO, esc: esc, get: get, put: put,
    lang: function () { return LANG; }, setLang: setLang,
    onLang: function (f) { listeners.push(f); },
    addLog: addLog, openReport: openReport, jobMark: jobMark, jobClear: jobClear, hasLog: function () { return readLog().length > 0; }
  };
})();
