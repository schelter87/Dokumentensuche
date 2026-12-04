// Dokumentensuche als Desktop-Programm (Tauri) für Windows und Linux.
// Die Oberfläche ist dieselbe wie im Web (web/ = Kopie von index.html, about.html, assets/, icons/).
// assets/native.js baut daraus window.dsNative und ruft diese Befehle auf.
//
// Ablauf beim Einlesen (gleich wie in desktop/main.js für Electron):
//   1. list_paths: Ordner/Dateien auflisten (Pfade, Unterordner) – noch ohne Inhalt; ausgeschlossene Ordner
//      werden übersprungen, Fortschritt kommt als Ereignis „ds-progress“, cancel_list bricht ab
//   2. die Seite filtert nach Dateityp
//   3. read_files: Inhalte der passenden Dateien lesen (in Portionen, für den Fortschrittsbalken)

// Unter Windows kein zusätzliches Konsolenfenster
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::collections::HashSet;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use walkdir::WalkDir;

const MAX_ENTRIES: usize = 300_000;
const SNIFF: usize = 8000;
/// Höchstens etwa so viel Text pro read_files-Aufruf (die Seite fragt mit den restlichen Dateien weiter)
const CHUNK_BYTES: u64 = 64 * 1024 * 1024;
const LOG_MAX: u64 = 1024 * 1024;

/// Aktuelle Zeit als „2026-12-04T10:55:01Z“ (UTC), ohne zusätzliche Bibliothek
fn iso_now() -> String {
    let secs = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(0);
    let (days, rem) = (secs.div_euclid(86_400), secs.rem_euclid(86_400));
    // Tage seit 1970 → Datum (Algorithmus von H. Hinnant)
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{:04}-{:02}-{:02}T{:02}:{:02}:{:02}Z", y, m, d, rem / 3600, rem % 3600 / 60, rem % 60)
}

/* ---------- Protokoll ----------
 * Windows: %LOCALAPPDATA%\io.github.schelter87.dokumentensuche\logs\dokumentensuche.log
 * Linux:   ~/.local/share/io.github.schelter87.dokumentensuche/logs/dokumentensuche.log */
static LOG_FILE: OnceLock<PathBuf> = OnceLock::new();
static LOG_LOCK: Mutex<()> = Mutex::new(());
fn log(line: &str) {
    let Some(file) = LOG_FILE.get() else { return };
    let _g = LOG_LOCK.lock();
    if let Some(dir) = file.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    if std::fs::metadata(file).map(|m| m.len() > LOG_MAX).unwrap_or(false) {
        let _ = std::fs::rename(file, file.with_file_name("dokumentensuche.old.log"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(file) {
        let _ = writeln!(f, "{} {}", iso_now(), line.replace('\n', "\n    "));
    }
}

/// Nur zuletzt aufgelistete Dateien und Ordner dürfen gelesen, geöffnet oder gezeigt werden.
#[derive(Default)]
struct Known(Mutex<HashSet<PathBuf>>);

#[derive(Serialize)]
struct FileMeta {
    abs: String,
    rel: String,
}

#[derive(Serialize)]
struct DirMeta {
    abs: String,
    rel: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ListResult {
    files: Vec<FileMeta>,
    dirs: Vec<DirMeta>,
    root_dir: Option<String>,
    error: Option<String>,
    cancelled: bool,
    truncated: bool,
    excluded: u64,
}

#[derive(Serialize, Clone)]
struct Progress {
    files: usize,
    dirs: usize,
}

/// Abbruch des laufenden Auflistens (Knopf „Abbrechen“)
#[derive(Default)]
struct Cancel(AtomicBool);

/// Ordner ausschließen: exakter Name (ohne Groß-/Kleinschreibung) oder Muster mit * und ?
fn glob_match(pat: &[char], name: &[char]) -> bool {
    match (pat.first(), name.first()) {
        (None, None) => true,
        (Some('*'), _) => glob_match(&pat[1..], name) || (!name.is_empty() && glob_match(pat, &name[1..])),
        (Some('?'), Some(_)) => glob_match(&pat[1..], &name[1..]),
        (Some(p), Some(n)) if p == n => glob_match(&pat[1..], &name[1..]),
        _ => false,
    }
}
fn is_excluded(name: &str, excludes: &[Vec<char>]) -> bool {
    let n: Vec<char> = name.to_lowercase().chars().collect();
    excludes.iter().any(|p| glob_match(p, &n))
}

#[derive(Serialize)]
struct Content {
    text: Option<String>,
    bin: bool,
    big: bool,
}

fn rel_str(p: &Path) -> String {
    p.to_string_lossy().replace('\\', "/")
}

/// Text erkennen: UTF-16 mit BOM, sonst UTF-8; ist das ungültig, Windows-1252 (ältere ANSI-Dateien).
fn decode(bytes: &[u8]) -> String {
    if bytes.starts_with(&[0xFF, 0xFE]) {
        return encoding_rs::UTF_16LE.decode(bytes).0.into_owned();
    }
    if bytes.starts_with(&[0xFE, 0xFF]) {
        return encoding_rs::UTF_16BE.decode(bytes).0.into_owned();
    }
    let b = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(bytes);
    match std::str::from_utf8(b) {
        Ok(s) => s.to_owned(),
        Err(_) => encoding_rs::WINDOWS_1252.decode(b).0.into_owned(),
    }
}

/// Binärdatei (Programm, Bild, Office, PDF …): Null-Byte in den ersten 8000 Bytes, außer bei UTF-16 mit BOM.
fn is_binary(head: &[u8]) -> bool {
    !(head.starts_with(&[0xFF, 0xFE]) || head.starts_with(&[0xFE, 0xFF])) && head.contains(&0)
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[tauri::command]
async fn pick_folder(app: AppHandle) -> Option<String> {
    app.dialog()
        .file()
        .blocking_pick_folder()
        .and_then(|p| p.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
async fn list_paths(app: AppHandle, paths: Vec<String>, excludes: Option<Vec<String>>, known: State<'_, Known>, cancel: State<'_, Cancel>) -> Result<ListResult, String> {
    cancel.0.store(false, Ordering::SeqCst);
    let ex: Vec<Vec<char>> = excludes.unwrap_or_default().iter().map(|x| x.trim().to_lowercase()).filter(|x| !x.is_empty()).map(|x| x.chars().collect()).collect();
    let (mut files, mut dirs, mut next) = (Vec::new(), Vec::new(), HashSet::new());
    let (mut excluded, mut truncated, mut cancelled) = (0u64, false, false);
    let existing: Vec<PathBuf> = paths.iter().map(PathBuf::from).filter(|p| p.exists()).collect();
    if existing.is_empty() {
        return Ok(ListResult { files, dirs, root_dir: None, error: Some("notfound".into()), cancelled, truncated, excluded });
    }
    // Genau ein Ordner: Pfade relativ zu diesem Ordner. Sonst: relativ zum jeweiligen Elternordner (mit Namen).
    let single = existing.len() == 1 && existing[0].is_dir();
    let root_dir = if single { Some(existing[0].to_string_lossy().into_owned()) } else { None };
    let mut last = Instant::now();
    'outer: for item in &existing {
        let base = if single { item.clone() } else { item.parent().map(Path::to_path_buf).unwrap_or_else(|| item.clone()) };
        if item.is_file() {
            files.push(FileMeta { abs: item.to_string_lossy().into_owned(), rel: rel_str(item.strip_prefix(&base).unwrap_or(item)) });
            next.insert(item.clone());
            continue;
        }
        let walker = WalkDir::new(item).follow_links(false).into_iter().filter_entry(|e| {
            // Ausgeschlossene Ordner gar nicht erst betreten (spart auf dem NAS viel Zeit). Der gewählte Ordner selbst zählt nicht.
            if e.depth() > 0 && e.file_type().is_dir() && is_excluded(&e.file_name().to_string_lossy(), &ex) {
                excluded += 1;
                return false;
            }
            true
        });
        for entry in walker.filter_map(Result::ok) {
            if cancel.0.load(Ordering::SeqCst) {
                cancelled = true;
                break 'outer;
            }
            if files.len() + dirs.len() >= MAX_ENTRIES {
                truncated = true;
                break 'outer;
            }
            let p = entry.path();
            let rel = rel_str(p.strip_prefix(&base).unwrap_or(p));
            if entry.file_type().is_dir() {
                if !rel.is_empty() {
                    dirs.push(DirMeta { abs: p.to_string_lossy().into_owned(), rel });
                }
                next.insert(p.to_path_buf());
            } else if entry.file_type().is_file() {
                files.push(FileMeta { abs: p.to_string_lossy().into_owned(), rel });
                next.insert(p.to_path_buf());
            }
            if last.elapsed().as_millis() >= 250 {
                last = Instant::now();
                let _ = app.emit("ds-progress", Progress { files: files.len(), dirs: dirs.len() });
            }
        }
    }
    log(&format!(
        "Auflisten: {} → {} Dateien, {} Ordner, {} ausgeschlossen{}{}",
        paths.join(" | "), files.len(), dirs.len(), excluded,
        if truncated { ", GRENZE ERREICHT" } else { "" },
        if cancelled { ", ABGEBROCHEN" } else { "" }
    ));
    if cancelled {
        return Ok(ListResult { files: vec![], dirs: vec![], root_dir, error: None, cancelled, truncated, excluded });
    }
    *known.0.lock().unwrap() = next;
    Ok(ListResult { files, dirs, root_dir, error: None, cancelled, truncated, excluded })
}

#[tauri::command]
fn cancel_list(cancel: State<'_, Cancel>) {
    cancel.0.store(true, Ordering::SeqCst);
}

#[tauri::command]
async fn read_files(paths: Vec<String>, max_size: u64, known: State<'_, Known>) -> Result<Vec<Content>, String> {
    let set = known.0.lock().unwrap().clone();
    let mut out = Vec::new();
    let mut bytes: u64 = 0;
    for p in &paths {
        // Höchstens etwa CHUNK_BYTES Text pro Aufruf – die Seite fragt mit den restlichen Dateien weiter
        if !out.is_empty() && bytes >= CHUNK_BYTES {
            break;
        }
        let path = Path::new(p);
        let none = Content { text: None, bin: false, big: false };
        if !set.contains(path) {
            out.push(none);
            continue;
        }
        let Ok(mut f) = std::fs::File::open(path) else { out.push(none); continue };
        let size = f.metadata().map(|m| m.len()).unwrap_or(0);
        let mut head = vec![0u8; SNIFF];
        let n = f.read(&mut head).unwrap_or(0);
        head.truncate(n);
        if is_binary(&head) {
            out.push(Content { text: None, bin: true, big: false });
            continue;
        }
        if max_size > 0 && size > max_size {
            out.push(Content { text: None, bin: false, big: true });
            continue;
        }
        let mut rest = Vec::new();
        let _ = f.read_to_end(&mut rest);
        head.extend_from_slice(&rest);
        bytes += head.len() as u64;
        out.push(Content { text: Some(decode(&head)), bin: false, big: false });
    }
    Ok(out)
}

#[tauri::command]
fn write_log(text: String) {
    let t: String = text.chars().take(4000).collect();
    log(&format!("Seite: {}", t));
}

#[tauri::command]
fn log_path() -> String {
    LOG_FILE.get().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

#[tauri::command]
fn open_log(app: AppHandle) -> bool {
    let Some(p) = LOG_FILE.get() else { return false };
    if !p.exists() {
        log("Protokoll geöffnet");
    }
    app.opener().open_path(p.to_string_lossy().into_owned(), None::<&str>).is_ok()
}

#[tauri::command]
fn open_path(app: AppHandle, path: String, known: State<'_, Known>) -> bool {
    if !known.0.lock().unwrap().contains(Path::new(&path)) {
        return false;
    }
    app.opener().open_path(path, None::<&str>).is_ok()
}

#[tauri::command]
fn show_in_folder(app: AppHandle, path: String, known: State<'_, Known>) -> bool {
    if !known.0.lock().unwrap().contains(Path::new(&path)) {
        return false;
    }
    app.opener().reveal_item_in_dir(path).is_ok()
}

#[tauri::command]
fn open_url(app: AppHandle, url: String) -> bool {
    if !url.to_lowercase().starts_with("https://") {
        return false;
    }
    app.opener().open_url(url, None::<&str>).is_ok()
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(Known::default())
        .manage(Cancel::default())
        .setup(|app| {
            if let Ok(dir) = app.path().app_log_dir() {
                let _ = LOG_FILE.set(dir.join("dokumentensuche.log"));
            }
            // Programmfehler (panic) ins Protokoll schreiben, bevor das Programm endet
            let prev = std::panic::take_hook();
            std::panic::set_hook(Box::new(move |info| {
                log(&format!("ABSTURZ (panic): {}", info));
                prev(info);
            }));
            log(&format!(
                "Start: Dokumentensuche {} (Tauri) · {} {}",
                app.package_info().version, std::env::consts::OS, std::env::consts::ARCH
            ));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![app_version, pick_folder, list_paths, cancel_list, read_files, write_log, log_path, open_log, open_path, show_in_folder, open_url])
        .run(tauri::generate_context!())
        .expect("Dokumentensuche konnte nicht gestartet werden");
}
