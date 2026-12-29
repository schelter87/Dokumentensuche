// Dokumentensuche als Desktop-Programm (Tauri) für Windows und Linux.
// Die Oberfläche ist dieselbe wie im Web (web/ = Kopie von index.html, about.html, assets/, icons/).
// assets/native.js baut daraus window.dsNative und ruft diese Befehle auf.
//
// Ablauf beim Einlesen (gleich wie in desktop/main.js für Electron):
//   1. list_paths: Ordner/Dateien auflisten (Pfade, Unterordner) – noch ohne Inhalt; ausgeschlossene Ordner
//      werden übersprungen, Fortschritt kommt als Ereignis „ds-progress“, cancel_list bricht ab
//   2. die Seite filtert nach Dateityp
//   3. read_files: Inhalte der passenden Dateien lesen (in Portionen, für den Fortschrittsbalken)
// Außerdem: hash_files (SHA-256 für „Doppelte finden“), transfer / undo_transfer („Kopieren nach“, „Verschieben nach“).

// Unter Windows kein zusätzliches Konsolenfenster
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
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
    /// Größe in Bytes und Änderungszeit (ms seit 1970) – nur mit with_meta
    size: Option<u64>,
    mtime: Option<i64>,
}

fn meta_of(m: &std::fs::Metadata) -> (Option<u64>, Option<i64>) {
    let t = m.modified().ok().and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as i64);
    (Some(m.len()), t)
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
async fn list_paths(app: AppHandle, paths: Vec<String>, excludes: Option<Vec<String>>, with_meta: Option<bool>, known: State<'_, Known>, cancel: State<'_, Cancel>) -> Result<ListResult, String> {
    let with_meta = with_meta.unwrap_or(false);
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
            let (size, mtime) = if with_meta { item.metadata().map(|m| meta_of(&m)).unwrap_or((None, None)) } else { (None, None) };
            files.push(FileMeta { abs: item.to_string_lossy().into_owned(), rel: rel_str(item.strip_prefix(&base).unwrap_or(item)), size, mtime });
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
                // Unter Windows liefert walkdir Größe und Datum ohne zusätzlichen Zugriff (aus der Ordnerliste)
                let (size, mtime) = if with_meta { entry.metadata().map(|m| meta_of(&m)).unwrap_or((None, None)) } else { (None, None) };
                files.push(FileMeta { abs: p.to_string_lossy().into_owned(), rel, size, mtime });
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

/// Prüfsumme (SHA-256) je Datei, für „Doppelte finden“ (gleicher Inhalt). None bei Fehler oder unbekannter Datei.
#[tauri::command]
async fn hash_files(paths: Vec<String>, known: State<'_, Known>) -> Result<Vec<Option<String>>, String> {
    let set = known.0.lock().unwrap().clone();
    Ok(paths
        .iter()
        .map(|p| {
            if !set.contains(Path::new(p)) {
                return None;
            }
            let mut f = std::fs::File::open(p).ok()?;
            let mut h = Sha256::new();
            let mut buf = vec![0u8; 1 << 20];
            loop {
                let n = f.read(&mut buf).ok()?;
                if n == 0 {
                    break;
                }
                h.update(&buf[..n]);
            }
            Some(h.finalize().iter().map(|b| format!("{:02x}", b)).collect())
        })
        .collect())
}

/* ---------- Kopieren und Verschieben ----------
 * Nur zuvor aufgelistete Dateien. rel (relativer Pfad ab dem eingelesenen Ordner) wird nur bei „Ordnerstruktur
 * beibehalten“ verwendet und darf keine „..“, Laufwerksangaben oder absoluten Pfade enthalten.
 * conflict: "skip" | "rename" | "replace". Gelöscht wird nie etwas – außer der Quelldatei beim Verschieben. */
#[derive(Deserialize)]
struct TransferItem {
    abs: String,
    rel: String,
}
#[derive(Deserialize)]
struct TransferOpts {
    mode: String,
    target: String,
    keep: bool,
    conflict: String,
    items: Vec<TransferItem>,
}
#[derive(Serialize)]
struct TransferRes {
    src: String,
    dst: Option<String>,
    status: String,
    msg: String,
    /// Fehlernummer des Betriebssystems und Arbeitsschritt (rename, copy, remove, mkdir) – für Fehlermeldung und Protokoll
    os: Option<i32>,
    step: String,
}
#[derive(Serialize)]
struct TransferOut {
    error: Option<String>,
    results: Vec<TransferRes>,
}
#[derive(Deserialize)]
struct Pair {
    src: String,
    dst: String,
}

fn safe_rel(rel: &str) -> Option<Vec<String>> {
    let parts: Vec<String> = rel.split(['/', '\\']).filter(|x| !x.is_empty()).map(String::from).collect();
    if parts.is_empty() || parts.iter().any(|x| x == ".." || x == "." || x.contains(':')) {
        return None;
    }
    Some(parts)
}
fn free_name(p: &Path) -> std::io::Result<PathBuf> {
    let dir = p.parent().map(Path::to_path_buf).unwrap_or_default();
    let stem = p.file_stem().map(|x| x.to_string_lossy().into_owned()).unwrap_or_default();
    let ext = p.extension().map(|x| format!(".{}", x.to_string_lossy())).unwrap_or_default();
    for i in 2..10000 {
        let c = dir.join(format!("{} ({}){}", stem, i, ext));
        if std::fs::symlink_metadata(&c).is_err() {
            return Ok(c);
        }
    }
    Err(std::io::Error::other("no free name"))
}
/// Fehler mit Arbeitsschritt
struct Fail {
    e: std::io::Error,
    step: &'static str,
}
fn at(step: &'static str) -> impl Fn(std::io::Error) -> Fail {
    move |e| Fail { e, step }
}
/// Kopieren und das Änderungsdatum der Quelle übernehmen
fn copy_keep_time(src: &Path, dst: &Path, overwrite: bool) -> Result<(), Fail> {
    if !overwrite && std::fs::symlink_metadata(dst).is_ok() {
        return Err(Fail { e: std::io::Error::from(std::io::ErrorKind::AlreadyExists), step: "copy" });
    }
    std::fs::copy(src, dst).map_err(at("copy"))?;
    if let Ok(t) = std::fs::metadata(src).and_then(|m| m.modified()) {
        if let Ok(f) = std::fs::OpenOptions::new().write(true).open(dst) {
            let _ = f.set_modified(t);
        }
    }
    Ok(())
}
/// Verschieben. Geht Umbenennen nicht (anderes Laufwerk, unter Windows teils auch „kein Zugriff“): kopieren, dann
/// Original entfernen – klappt das Entfernen nicht, Kopie wieder weg. So geht nie eine Datei verloren.
fn move_file(src: &Path, dst: &Path, overwrite: bool) -> Result<(), Fail> {
    match std::fs::rename(src, dst) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Err(Fail { e, step: "rename" }),
        Err(_) => {
            copy_keep_time(src, dst, overwrite)?;
            if let Err(e) = std::fs::remove_file(src) {
                let _ = std::fs::remove_file(dst);
                return Err(Fail { e, step: "remove" });
            }
            Ok(())
        }
    }
}
fn err_code(e: &std::io::Error) -> String {
    format!("{:?}", e.kind())
}
fn fail_into(r: &mut TransferRes, f: &Fail) {
    r.msg = err_code(&f.e);
    r.os = f.e.raw_os_error();
    r.step = f.step.to_string();
}
fn fail_log(x: &TransferRes) -> String {
    format!("\n  Fehler {}{}{}: {}", x.msg, x.os.map(|n| format!(" ({})", n)).unwrap_or_default(), if x.step.is_empty() { String::new() } else { format!(" beim Schritt {}", x.step) }, x.src)
}

#[tauri::command]
async fn transfer(opts: TransferOpts, known: State<'_, Known>) -> Result<TransferOut, String> {
    let mv = opts.mode == "move";
    let conflict = match opts.conflict.as_str() { "rename" | "replace" => opts.conflict.clone(), _ => "skip".to_string() };
    // „E:“ ohne \ meint unter Windows den aktuellen Ordner auf E: – gemeint ist das Laufwerk selbst
    let t = opts.target.trim();
    let t = if t.len() == 2 && t.ends_with(':') && t.as_bytes()[0].is_ascii_alphabetic() { format!("{}{}", t, std::path::MAIN_SEPARATOR) } else { t.to_string() };
    let target = PathBuf::from(&t);
    if t.is_empty() || !target.is_dir() {
        return Ok(TransferOut { error: Some("target".into()), results: vec![] });
    }
    // damit „Zielordner öffnen“ geht
    known.0.lock().unwrap().insert(target.clone());
    let mut results = Vec::new();
    for it in &opts.items {
        let src = PathBuf::from(&it.abs);
        let mut r = TransferRes { src: it.abs.clone(), dst: None, status: "error".into(), msg: String::new(), os: None, step: String::new() };
        if !known.0.lock().unwrap().contains(&src) {
            r.msg = "UNKNOWN".into();
            results.push(r);
            continue;
        }
        let mut dst = if opts.keep {
            match safe_rel(&it.rel) {
                Some(parts) => parts.iter().fold(target.clone(), |a, x| a.join(x)),
                None => { r.msg = "BADPATH".into(); results.push(r); continue; }
            }
        } else {
            match src.file_name() { Some(n) => target.join(n), None => { r.msg = "BADPATH".into(); results.push(r); continue; } }
        };
        let same = match (std::fs::canonicalize(&src), std::fs::canonicalize(&dst)) { (Ok(a), Ok(b)) => a == b, _ => false };
        if same {
            r.dst = Some(dst.to_string_lossy().into_owned());
            r.status = "same".into();
            results.push(r);
            continue;
        }
        if let Some(parent) = dst.parent().filter(|p| !p.is_dir()) {
            if let Err(e) = std::fs::create_dir_all(parent) { fail_into(&mut r, &Fail { e, step: "mkdir" }); results.push(r); continue; }
        }
        if std::fs::symlink_metadata(&dst).is_ok() {
            if conflict == "skip" {
                r.dst = Some(dst.to_string_lossy().into_owned());
                r.status = "skipped".into();
                r.msg = "exists".into();
                results.push(r);
                continue;
            }
            if conflict == "rename" {
                match free_name(&dst) { Ok(d) => dst = d, Err(e) => { r.msg = err_code(&e); results.push(r); continue; } }
            }
        }
        let res = if mv { move_file(&src, &dst, conflict == "replace") } else { copy_keep_time(&src, &dst, conflict == "replace") };
        match res {
            Ok(()) => {
                let mut k = known.0.lock().unwrap();
                k.insert(dst.clone());
                if mv { k.remove(&src); }
                r.dst = Some(dst.to_string_lossy().into_owned());
                r.status = "ok".into();
            }
            Err(f) => fail_into(&mut r, &f),
        }
        results.push(r);
    }
    let c = |st: &str| results.iter().filter(|x| x.status == st).count();
    let errs: String = results.iter().filter(|x| x.status == "error").take(20).map(fail_log).collect();
    log(&format!(
        "{} nach {} ({}, gleiche Namen: {}): {} ok, {} übersprungen, {} unverändert, {} Fehler{}",
        if mv { "Verschieben" } else { "Kopieren" }, t, if opts.keep { "mit Ordnerstruktur" } else { "flach" }, conflict,
        c("ok"), c("skipped"), c("same"), c("error"), errs
    ));
    Ok(TransferOut { error: None, results })
}

/// Verschieben rückgängig: jede Datei von dst zurück nach src (nur wenn src frei ist)
#[tauri::command]
async fn undo_transfer(pairs: Vec<Pair>, known: State<'_, Known>) -> Result<Vec<TransferRes>, String> {
    let mut out = Vec::new();
    for p in &pairs {
        let (src, dst) = (PathBuf::from(&p.src), PathBuf::from(&p.dst));
        let mut r = TransferRes { src: p.src.clone(), dst: Some(p.dst.clone()), status: "error".into(), msg: String::new(), os: None, step: String::new() };
        if !known.0.lock().unwrap().contains(&dst) {
            r.msg = "UNKNOWN".into();
        } else if std::fs::symlink_metadata(&src).is_ok() {
            r.status = "skipped".into();
            r.msg = "exists".into();
        } else {
            if let Some(parent) = src.parent().filter(|p| !p.is_dir()) { let _ = std::fs::create_dir_all(parent); }
            match move_file(&dst, &src, false) {
                Ok(()) => {
                    let mut k = known.0.lock().unwrap();
                    k.insert(src.clone());
                    k.remove(&dst);
                    r.status = "ok".into();
                }
                Err(f) => fail_into(&mut r, &f),
            }
        }
        out.push(r);
    }
    let ok = out.iter().filter(|x| x.status == "ok").count();
    let errs: String = out.iter().filter(|x| x.status == "error").take(20).map(fail_log).collect();
    log(&format!("Verschieben rückgängig: {} ok, {} nicht möglich{}", ok, out.len() - ok, errs));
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
        .invoke_handler(tauri::generate_handler![app_version, pick_folder, list_paths, cancel_list, read_files, hash_files, transfer, undo_transfer, write_log, log_path, open_log, open_path, show_in_folder, open_url])
        .run(tauri::generate_context!())
        .expect("Dokumentensuche konnte nicht gestartet werden");
}
