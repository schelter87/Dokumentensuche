// Dokumentensuche als Desktop-Programm (Tauri) für Windows und Linux.
// Die Oberfläche ist dieselbe wie im Web (web/ = Kopie von index.html, about.html, assets/, icons/).
// assets/native.js baut daraus window.dsNative und ruft diese Befehle auf.

// Unter Windows kein zusätzliches Konsolenfenster
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;
use walkdir::WalkDir;

const MAX_FILES: usize = 200_000;

/// Nur zuletzt eingelesene Dateien dürfen geöffnet bzw. im Ordner gezeigt werden.
#[derive(Default)]
struct Known(Mutex<HashSet<PathBuf>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileEntry {
    abs: String,
    rel: String,
    text: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ReadResult {
    files: Vec<FileEntry>,
    skipped_large: u64,
    skipped_type: u64,
    error: Option<String>,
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
async fn read_folder(dir: String, exts: Option<Vec<String>>, max_size: u64, known: State<'_, Known>) -> Result<ReadResult, String> {
    let root = Path::new(&dir);
    if !root.is_dir() {
        return Ok(ReadResult { files: vec![], skipped_large: 0, skipped_type: 0, error: Some("notdir".into()) });
    }
    let want: Option<Vec<String>> = exts.filter(|e| !e.is_empty()).map(|e| e.into_iter().map(|x| x.to_lowercase()).collect());
    let (mut files, mut next) = (Vec::new(), HashSet::new());
    let (mut skipped_large, mut skipped_type) = (0u64, 0u64);
    for entry in WalkDir::new(root).follow_links(false).into_iter().filter_map(Result::ok) {
        if files.len() >= MAX_FILES {
            break;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if let Some(w) = &want {
            if !w.iter().any(|x| name.ends_with(x.as_str())) {
                skipped_type += 1;
                continue;
            }
        }
        let size = entry.metadata().map(|m| m.len()).unwrap_or(0);
        if max_size > 0 && size > max_size {
            skipped_large += 1;
            continue;
        }
        if let Ok(bytes) = std::fs::read(entry.path()) {
            let rel = entry.path().strip_prefix(root).unwrap_or(entry.path()).to_string_lossy().replace('\\', "/");
            files.push(FileEntry { abs: entry.path().to_string_lossy().into_owned(), rel, text: decode(&bytes) });
            next.insert(entry.path().to_path_buf());
        }
    }
    *known.0.lock().unwrap() = next;
    Ok(ReadResult { files, skipped_large, skipped_type, error: None })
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
        .invoke_handler(tauri::generate_handler![app_version, pick_folder, read_folder, open_path, show_in_folder, open_url])
        .run(tauri::generate_context!())
        .expect("Dokumentensuche konnte nicht gestartet werden");
}
