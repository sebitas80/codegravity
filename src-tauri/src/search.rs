//! Text search across the workspace, using every processor core.

use rayon::prelude::*;
use serde::Serialize;
use serde_json::{json, Value};
use std::fs;
use std::path::{Path, PathBuf};

const TEXT_EXTS: &[&str] = &[
    "ts", "tsx", "js", "jsx", "mjs", "cjs", "mts", "cts", "json", "jsonc", "md", "mdx", "txt", "rst", "csv", "log", "css", "scss",
    "sass", "less", "html", "htm", "xml", "svg", "yaml", "yml", "toml", "env", "sh", "bash", "zsh", "ps1", "bat", "cmd", "py",
    "pyw", "rs", "go", "java", "c", "cc", "cpp", "h", "hpp", "cs", "php", "rb", "lua", "dart", "swift", "kt", "kts", "gradle",
    "vue", "svelte", "astro", "graphql", "gql", "prisma", "sql", "ini", "cfg", "conf", "properties",
    // Extensionless and dot-files: the part after the last dot, or the whole name.
    "dockerfile", "makefile", "license", "readme", "gitignore", "gitattributes", "editorconfig", "npmrc", "prettierrc", "eslintrc",
];
const IGNORED: &[&str] = &["node_modules", ".git", "dist", "dist-electron", ".next", "__pycache__", ".cache", "coverage", "target"];
const DEFAULT_MAX_RESULTS: usize = 200;
/// Bigger files are generated bundles or data dumps: slow to scan and useless as results.
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_LINE_CHARS: usize = 150;
/// Files searched at a time: enough to keep every core busy, few enough to stop early once there are plenty of results.
const BATCH: usize = 256;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Match {
    file: PathBuf,
    line_number: usize,
    line: String,
    /// In UTF-16 units, the way the editor counts columns.
    column: usize,
}

pub fn collect_files(dir: &Path, files: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_lowercase();
        if IGNORED.contains(&name.as_str()) {
            continue;
        }
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            collect_files(&entry.path(), files);
        } else if name.starts_with(".env.") || TEXT_EXTS.contains(&name.rsplit('.').next().unwrap_or_default()) {
            files.push(entry.path());
        }
    }
}

fn search_file(file: &Path, query: &str, max: usize) -> Vec<Match> {
    if !fs::metadata(file).is_ok_and(|m| m.len() <= MAX_FILE_BYTES) {
        return Vec::new();
    }
    let Ok(bytes) = fs::read(file) else { return Vec::new() };
    let text = String::from_utf8_lossy(&bytes);
    // Most files don't contain the text at all: find that out before going line by line.
    if !text.to_lowercase().contains(query) {
        return Vec::new();
    }
    text.split('\n')
        .enumerate()
        .filter_map(|(i, line)| {
            let lower = line.to_lowercase();
            let at = lower.find(query)?;
            Some(Match {
                file: file.to_path_buf(),
                line_number: i + 1,
                line: line.trim().chars().take(MAX_LINE_CHARS).collect(),
                column: lower[..at].encode_utf16().count(),
            })
        })
        .take(max)
        .collect()
}

#[tauri::command(async)]
pub fn search_in_files(query: String, root_path: PathBuf, max_results: Option<usize>) -> Value {
    if query.trim().is_empty() || root_path.as_os_str().is_empty() {
        return json!({ "success": true, "results": [] });
    }
    let query = query.to_lowercase();
    let max = max_results.unwrap_or(DEFAULT_MAX_RESULTS);
    let mut files = Vec::new();
    collect_files(&root_path, &mut files);

    let mut results: Vec<Match> = Vec::new();
    for batch in files.chunks(BATCH) {
        let found: Vec<Vec<Match>> = batch.par_iter().map(|file| search_file(file, &query, max)).collect();
        results.extend(found.into_iter().flatten());
        if results.len() >= max {
            break;
        }
    }
    results.truncate(max);
    json!({ "success": true, "results": results })
}
