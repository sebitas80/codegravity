//! File system access for the explorer, the editor and the agent.

use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Value};
use std::fs;
use std::io::{Error, Result as IoResult};
use std::path::{Path, PathBuf};

const IGNORED: &[&str] = &["node_modules", ".git", "dist", "dist-electron", ".next", "__pycache__", ".cache"];

/// Broader ignore list for the /init project scanner: any dependency, build or version-control folder.
const SCAN_IGNORED: &[&str] = &[
    "node_modules", ".git", "dist", "dist-electron", "build", "out", "target", "release", "vendor", "venv", ".venv", "env",
    "__pycache__", ".next", ".nuxt", ".cache", "coverage", ".idea", ".vscode", "bin", "obj", ".gradle", ".mvn", "Pods",
    ".dart_tool", ".pytest_cache",
];
const KEY_FILES: &[&str] = &["package.json", "tsconfig.json", "README.md", "pyproject.toml", "Cargo.toml", "go.mod"];
const MAX_SCAN_ENTRIES: usize = 4000;
const MAX_KEY_FILE_CHARS: usize = 4000;

fn done(result: IoResult<()>) -> Value {
    match result {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

fn refuse(reason: &str) -> IoResult<()> {
    Err(Error::other(reason))
}

/// The interface sorts the entries: it knows the language's alphabetical order.
#[tauri::command(async)]
pub fn fs_read_dir(path: PathBuf) -> Value {
    let read = || -> IoResult<Vec<Value>> {
        let mut entries = Vec::new();
        for entry in fs::read_dir(&path)? {
            let entry = entry?;
            let name = entry.file_name().to_string_lossy().into_owned();
            if IGNORED.contains(&name.as_str()) {
                continue;
            }
            let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
            entries.push(json!({ "name": name, "path": path.join(&name), "isDirectory": is_dir }));
        }
        Ok(entries)
    };
    match read() {
        Ok(entries) => json!({ "success": true, "entries": entries }),
        Err(err) => json!({ "success": false, "entries": [], "error": err.to_string() }),
    }
}

/// Files that aren't valid UTF-8 are read as Windows-1252 (the usual "ANSI" encoding): decoding
/// them as UTF-8 would replace every accented letter, and saving would make that permanent.
fn decode_text(bytes: Vec<u8>) -> String {
    String::from_utf8(bytes).unwrap_or_else(|err| encoding_rs::WINDOWS_1252.decode_without_bom_handling(err.as_bytes()).0.into_owned())
}

#[tauri::command(async)]
pub fn fs_read_file(path: PathBuf) -> Value {
    match fs::read(path) {
        // A NUL byte near the start means it's a binary file: the interface shows a "can't open" view.
        Ok(bytes) if bytes.iter().take(8000).any(|b| *b == 0) => json!({ "success": true, "content": "", "isBinary": true }),
        Ok(bytes) => json!({ "success": true, "content": decode_text(bytes), "isBinary": false }),
        Err(err) => json!({ "success": false, "content": "", "error": err.to_string() }),
    }
}

#[tauri::command(async)]
pub fn fs_read_file_binary(path: PathBuf) -> Value {
    match fs::read(path) {
        Ok(bytes) => json!({ "success": true, "base64": STANDARD.encode(bytes) }),
        Err(err) => json!({ "success": false, "base64": "", "error": err.to_string() }),
    }
}

/// Creates the missing folders too: the agent can propose files in folders that don't exist yet.
fn write_with_parents(path: &Path, content: &str) -> IoResult<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    fs::write(path, content)
}

#[tauri::command(async)]
pub fn fs_write_file(path: PathBuf, content: String) -> Value {
    done(write_with_parents(&path, &content))
}

#[tauri::command(async)]
pub fn fs_create_file(path: PathBuf) -> Value {
    done(if path.exists() { refuse("File already exists") } else { write_with_parents(&path, "") })
}

#[tauri::command(async)]
pub fn fs_create_dir(path: PathBuf) -> Value {
    done(if path.exists() { refuse("Folder already exists") } else { fs::create_dir_all(&path) })
}

fn move_entry(from: &str, to: &str) -> IoResult<()> {
    if from == to {
        return refuse("Source and destination are the same");
    }
    if !Path::new(from).exists() {
        return refuse("Source does not exist");
    }
    // On case-insensitive disks "a.txt" -> "A.txt" finds itself at the destination: that's a valid rename.
    let case_only = !cfg!(target_os = "linux") && from.to_lowercase() == to.to_lowercase();
    if !case_only {
        if Path::new(to).exists() {
            return refuse("A file or folder already exists at the destination");
        }
        // Component by component, and ignoring case where the disk does.
        let fold = |p: &str| PathBuf::from(if cfg!(target_os = "linux") { p.to_string() } else { p.to_lowercase() });
        if fold(to).starts_with(fold(from)) {
            return refuse("Cannot move a folder into itself");
        }
    }
    fs::rename(from, to)
}

#[tauri::command(async)]
pub fn fs_move(from: String, to: String) -> Value {
    done(move_entry(&from, &to))
}

#[tauri::command(async)]
pub fn fs_delete(path: PathBuf) -> Value {
    let delete = || -> IoResult<()> {
        // Not `exists()`, which looks through links: a link is removed itself, never what it points to.
        let Ok(meta) = fs::symlink_metadata(&path) else { return refuse("Path does not exist") };
        if meta.is_dir() {
            fs::remove_dir_all(&path)
        } else {
            // On Windows a link to a folder has to be removed as a folder.
            fs::remove_file(&path).or_else(|err| if meta.is_symlink() { fs::remove_dir(&path) } else { Err(err) })
        }
    };
    done(delete())
}

fn copy_tree(from: &Path, to: &Path) -> IoResult<()> {
    if !fs::metadata(from)?.is_dir() {
        return fs::copy(from, to).map(|_| ());
    }
    // Listed before creating the destination, which may be inside the source.
    let entries = fs::read_dir(from)?.collect::<IoResult<Vec<_>>>()?;
    fs::create_dir_all(to)?;
    for entry in entries {
        copy_tree(&entry.path(), &to.join(entry.file_name()))?;
    }
    Ok(())
}

#[tauri::command(async)]
pub fn fs_copy(from: PathBuf, to: PathBuf) -> Value {
    done(if !from.exists() {
        refuse("Source does not exist")
    } else if to.exists() {
        refuse("A file or folder already exists at the destination")
    } else if to.starts_with(&from) {
        refuse("Cannot copy a folder into itself")
    } else {
        copy_tree(&from, &to)
    })
}

fn scan_tree(dir: &Path, depth: usize, lines: &mut Vec<String>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    let mut entries: Vec<(bool, String)> = entries
        .flatten()
        .map(|e| (e.file_type().is_ok_and(|t| t.is_dir()), e.file_name().to_string_lossy().into_owned()))
        .filter(|(_, name)| !SCAN_IGNORED.contains(&name.as_str()))
        .collect();
    entries.sort_by_cached_key(|(is_dir, name)| (!is_dir, name.to_lowercase()));

    for (is_dir, name) in entries {
        if lines.len() >= MAX_SCAN_ENTRIES {
            return;
        }
        lines.push(format!("{}{name}{}", "  ".repeat(depth), if is_dir { "/" } else { "" }));
        if is_dir {
            scan_tree(&dir.join(name), depth + 1, lines);
        }
    }
}

/// Folder tree plus the files that say most about a project, for the agent's /init.
#[tauri::command(async)]
pub fn fs_scan_project(root_path: PathBuf) -> Value {
    let mut lines = Vec::new();
    scan_tree(&root_path, 0, &mut lines);
    let key_files: Vec<Value> = KEY_FILES
        .iter()
        .filter_map(|name| {
            let text = String::from_utf8_lossy(&fs::read(root_path.join(name)).ok()?).into_owned();
            Some(json!({ "path": name, "content": text.chars().take(MAX_KEY_FILE_CHARS).collect::<String>() }))
        })
        .collect();
    json!({ "success": true, "tree": lines.join("\n"), "keyFiles": key_files })
}
