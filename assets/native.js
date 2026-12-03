/*
 * Dokumentensuche – Brücke zu den Desktop-Programmen.
 *
 * Electron: window.dsNative kommt schon aus desktop/preload.js, hier ist nichts zu tun.
 * Tauri:    window.__TAURI__ ist da (withGlobalTauri); hier wird daraus dieselbe Schnittstelle gebaut.
 * Browser:  keins von beiden → window.dsNative bleibt leer, die Seite läuft wie gewohnt.
 *
 * Schnittstelle window.dsNative:
 *   kind                     'electron' | 'tauri'
 *   version()                → Promise<string>  Programmversion
 *   pickFolder()             → Promise<string|null>  Ordner im Systemdialog wählen
 *   readFolder(dir, exts, maxSize)
 *                            → Promise<{ files: [{ abs, rel, text }], skippedLarge, skippedType, error }>
 *   openPath(abs)            Datei mit dem Standardprogramm öffnen (nur zuvor eingelesene Dateien)
 *   showInFolder(abs)        Datei im Explorer / Dateimanager zeigen
 *   openUrl(url)             https-Adresse im Standardbrowser öffnen
 */
(function () {
  'use strict';
  if (window.dsNative || !window.__TAURI__ || !window.__TAURI__.core) return;
  var invoke = window.__TAURI__.core.invoke;
  window.dsNative = {
    kind: 'tauri',
    version: function () { return invoke('app_version'); },
    pickFolder: function () { return invoke('pick_folder'); },
    readFolder: function (dir, exts, maxSize) { return invoke('read_folder', { dir: dir, exts: exts, maxSize: maxSize }); },
    openPath: function (p) { return invoke('open_path', { path: p }); },
    showInFolder: function (p) { return invoke('show_in_folder', { path: p }); },
    openUrl: function (u) { return invoke('open_url', { url: u }); }
  };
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
