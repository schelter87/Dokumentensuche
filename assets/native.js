/*
 * Dokumentensuche – Brücke zu den Desktop-Programmen.
 *
 * Electron: window.dsNative kommt schon aus desktop/preload.js, hier ist nichts zu tun.
 * Tauri:    window.__TAURI__ ist da (withGlobalTauri); hier wird daraus dieselbe Schnittstelle gebaut.
 * Browser:  keins von beiden → window.dsNative bleibt leer, die Seite läuft wie gewohnt.
 *
 * Schnittstelle window.dsNative:
 *   kind                  'electron' | 'tauri'
 *   version()             → Promise<string>  Programmversion
 *   pickFolder()          → Promise<string|null>  Ordner im Systemdialog wählen
 *   listPaths(paths, excludes, withMeta)
 *                         → Promise<{ files: [{abs, rel, size, mtime}], dirs: [{abs, rel}], rootDir, error, cancelled, truncated, excluded }>
 *                           Ordner (mit Unterordnern) und Dateien auflisten, noch ohne Inhalt.
 *                           excludes: Ordnernamen oder Muster (*, ?), die nicht betreten werden (z. B. #recycle, @eaDir)
 *                           withMeta: auch Größe (Bytes) und Änderungszeit (ms seit 1970) – sonst null (schneller auf dem NAS)
 *   hashFiles(abs[])      → Promise<[string|null]>  SHA-256 je Datei (für „Doppelte finden“)
 *   transfer({ mode: 'copy'|'move', target, keep, conflict: 'skip'|'rename'|'replace', items: [{abs, rel}] })
 *                         → Promise<{ error: null|'target', results: [{ src, dst, status: 'ok'|'skipped'|'same'|'error', msg }] }>
 *                           Kopieren/Verschieben in einen vorhandenen Ordner; keep = Ordnerstruktur (rel) beibehalten.
 *                           Überschreibt nur bei conflict 'replace'. Wird ins Protokoll geschrieben.
 *   undoTransfer([{src, dst}]) → Promise<[{ src, dst, status, msg }]>  Verschobenes zurück (nur wenn src frei ist)
 *   cancel()              laufendes Auflisten abbrechen (listPaths liefert dann cancelled: true)
 *   onProgress(cb)        cb({ files, dirs }) etwa alle 250 ms während des Auflistens
 *   readFiles(abs[], maxSize)
 *                         → Promise<[{ text|null, bin, big }]>  Inhalte (Binärdateien und zu große: text = null).
 *                           Liefert höchstens etwa 64 MB Text pro Aufruf – also ggf. weniger Einträge als angefragt.
 *   openPath(abs)         Datei oder Ordner mit dem Standardprogramm öffnen (nur zuvor aufgelistete)
 *   showInFolder(abs)     Datei/Ordner im Explorer bzw. Dateimanager zeigen
 *   openUrl(url)          https-Adresse im Standardbrowser öffnen
 *   log(text)             Zeile in die Protokolldatei des Programms schreiben (Fehler der Seite)
 *   logPath()             → Promise<string>  Pfad der Protokolldatei
 *   openLog()             Protokolldatei mit dem Standardprogramm öffnen
 *   pathForFile(file)     nur Electron: Pfad einer hineingezogenen Datei / eines Ordners
 *
 * Hineinziehen: Electron liefert normale Drop-Ereignisse (Pfad über pathForFile).
 * Tauri meldet Pfade über eigene Ereignisse; daraus werden hier die DOM-Ereignisse
 * 'ds-native-drag' (detail.over) und 'ds-native-drop' (detail.paths) gemacht.
 */
(function () {
  'use strict';
  if (window.dsNative || !window.__TAURI__ || !window.__TAURI__.core) return;
  var invoke = window.__TAURI__.core.invoke;
  window.dsNative = {
    kind: 'tauri',
    version: function () { return invoke('app_version'); },
    pickFolder: function () { return invoke('pick_folder'); },
    listPaths: function (paths, excludes, withMeta) { return invoke('list_paths', { paths: paths, excludes: excludes || [], withMeta: !!withMeta }); },
    hashFiles: function (paths) { return invoke('hash_files', { paths: paths }); },
    transfer: function (o) {
      return invoke('transfer', { opts: { mode: o.mode === 'move' ? 'move' : 'copy', target: String(o.target || ''), keep: !!o.keep, conflict: String(o.conflict || 'skip'),
        items: (o.items || []).map(function (x) { return { abs: String(x.abs || ''), rel: String(x.rel || '') }; }) } });
    },
    undoTransfer: function (pairs) { return invoke('undo_transfer', { pairs: (pairs || []).map(function (x) { return { src: String(x.src || ''), dst: String(x.dst || '') }; }) }); },
    cancel: function () { return invoke('cancel_list'); },
    onProgress: function (cb) {
      if (window.__TAURI__.event) window.__TAURI__.event.listen('ds-progress', function (e) { var p = e.payload || {}; cb({ files: +p.files || 0, dirs: +p.dirs || 0 }); });
    },
    readFiles: function (paths, maxSize) { return invoke('read_files', { paths: paths, maxSize: maxSize }); },
    openPath: function (p) { return invoke('open_path', { path: p }); },
    showInFolder: function (p) { return invoke('show_in_folder', { path: p }); },
    openUrl: function (u) { return invoke('open_url', { url: u }); },
    log: function (t) { return invoke('write_log', { text: String(t) }); },
    logPath: function () { return invoke('log_path'); },
    openLog: function () { return invoke('open_log'); }
  };
  var ev = window.__TAURI__.event;
  if (ev && ev.listen) {
    function fire(name, detail) { document.dispatchEvent(new CustomEvent(name, { detail: detail })); }
    ev.listen('tauri://drag-enter', function () { fire('ds-native-drag', { over: true }); });
    ev.listen('tauri://drag-over', function () { fire('ds-native-drag', { over: true }); });
    ev.listen('tauri://drag-leave', function () { fire('ds-native-drag', { over: false }); });
    ev.listen('tauri://drag-drop', function (e) {
      fire('ds-native-drag', { over: false });
      var paths = e && e.payload && e.payload.paths;
      if (paths && paths.length) fire('ds-native-drop', { paths: paths });
    });
  }
  // Externe Links und window.open (Feedback „Auf GitHub öffnen“) im Standardbrowser statt im App-Fenster
  document.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('a[href^="http"]');
    if (a) { e.preventDefault(); window.dsNative.openUrl(a.href); }
  }, true);
  var origOpen = window.open;
  window.open = function (u) {
    if (/^https:\/\//i.test(String(u))) { window.dsNative.openUrl(String(u)); return null; }
    return origOpen.apply(window, arguments);
  };
})();
