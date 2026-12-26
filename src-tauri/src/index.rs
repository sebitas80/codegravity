//! Finds code by what it's about, not by its exact text.
//!
//! Every text file is split into pieces (a function, a class, a section…) and each one remembers its
//! words: `getUserName` counts as "get", "user" and "name". A search ranks the pieces by how many
//! of its words they have and how rare those are (BM25). It all stays in this computer's memory, and only
//! the files that changed are read again.

use crate::search::collect_files;
use rayon::prelude::*;
use regex::Regex;
use serde_json::{json, Value};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::SystemTime;

/// Bigger files are data or generated code.
const MAX_FILE_BYTES: u64 = 512 * 1024;
const MAX_FILES: usize = 20_000;
const MIN_LINES: usize = 8;
const MAX_LINES: usize = 60;
const PER_FILE: usize = 3;
const PREVIEW_LINES: usize = 30;

struct Piece {
    start: usize,
    end: usize,
    name: String,
    /// Sorted by word, with how much each one counts.
    words: Vec<(u32, f32)>,
    length: f32,
}

struct File {
    modified: Option<SystemTime>,
    size: u64,
    pieces: Vec<Piece>,
}

#[derive(Default)]
struct Index {
    root: PathBuf,
    files: HashMap<PathBuf, File>,
}

static INDEX: LazyLock<Mutex<Index>> = LazyLock::new(Default::default);

static DEFINITION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(concat!(
        r"^\s{0,4}(?:(?:export|default|pub(?:\([a-z]+\))?|public|private|protected|internal|static|async|abstract|final|override|unsafe|open|data|sealed|partial|virtual)\s+)*",
        r"(?:function\*?|fn|def|class|interface|struct|enum|trait|impl(?:<[^>]*>)?|type|func|fun|sub|module|namespace|object|const|let|var|void|int|string|bool|CREATE TABLE)\s+(?:\([^)]*\)\s*)?([\p{L}_$][\p{L}\p{N}_$]*)",
    ))
    .unwrap()
});
static HEADING: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^#{1,4}\s+(.+)$").unwrap());

/// The same word whatever its accents and, roughly, its ending: "Sesiones" and "sesión", "loading" and "load".
fn stem(word: &str) -> String {
    let plain: String = word
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ñ' => 'n',
            'ç' => 'c',
            c => c,
        })
        .collect();
    for ending in ["ations", "ation", "ings", "ing", "ers", "ies", "ed", "er", "es", "s", "e", "y"] {
        if let Some(rest) = plain.strip_suffix(ending) {
            if rest.chars().count() >= 4 {
                return rest.into();
            }
        }
    }
    plain
}

fn hash(word: &str) -> u32 {
    word.bytes().fold(0x811c_9dc5, |h, b| (h ^ u32::from(b)).wrapping_mul(0x0100_0193))
}

/// Calls `found` with each word of the text: the parts of every identifier, and the whole of it when it has several.
fn each_word(text: &str, mut found: impl FnMut(u32)) {
    for token in text.split(|c: char| !c.is_alphanumeric()).filter(|t| !t.is_empty()) {
        let chars: Vec<char> = token.chars().collect();
        let mut from = 0;
        let mut parts = 0;
        for i in 1..=chars.len() {
            let cut = i == chars.len()
                || (chars[i].is_uppercase() && !chars[i - 1].is_uppercase())
                || (chars[i].is_uppercase() && chars.get(i + 1).is_some_and(|c| c.is_lowercase()))
                || (chars[i].is_numeric() != chars[i - 1].is_numeric());
            if !cut {
                continue;
            }
            // One letter says nothing, except where words have no spaces between them.
            if i - from > 1 || !chars[from].is_ascii() {
                found(hash(&stem(&chars[from..i].iter().collect::<String>())));
                parts += 1;
            }
            from = i;
        }
        if parts > 1 {
            found(hash(&stem(token)));
        }
        // Chinese and Japanese: pairs of letters stand for words.
        if chars.len() > 2 && !chars[0].is_ascii() && !chars[0].is_lowercase() && !chars[0].is_uppercase() {
            chars.windows(2).for_each(|pair| found(hash(&pair.iter().collect::<String>())));
        }
    }
}

fn piece(lines: &[&str], start: usize, end: usize, name: String, path_words: &[u32]) -> Piece {
    let mut words: HashMap<u32, f32> = HashMap::new();
    let mut length = 0.0;
    for line in &lines[start..end] {
        each_word(line, |word| {
            *words.entry(word).or_default() += 1.0;
            length += 1.0;
        });
    }
    each_word(&name, |word| *words.entry(word).or_default() += 4.0);
    for word in path_words {
        *words.entry(*word).or_default() += 2.0;
    }
    let mut words: Vec<_> = words.into_iter().collect();
    words.sort_unstable_by_key(|(word, _)| *word);
    Piece { start: start + 1, end, name, words, length }
}

fn split(text: &str, relative: &str) -> Vec<Piece> {
    let lines: Vec<&str> = text.lines().collect();
    // Minified: nobody wrote it by hand.
    if lines.is_empty() || text.len() / lines.len() > 300 {
        return Vec::new();
    }
    let mut path_words = Vec::new();
    each_word(relative, |word| path_words.push(word));
    let markdown = relative.ends_with(".md") || relative.ends_with(".mdx");
    let named = |line: &str| (if markdown { &HEADING } else { &DEFINITION }).captures(line).map(|c| c[1].trim().to_string());

    let mut pieces = Vec::new();
    let mut start = 0;
    let mut name = String::new();
    for (i, line) in lines.iter().enumerate() {
        let length = i - start;
        let new_name = if length >= MIN_LINES || name.is_empty() { named(line) } else { None };
        if (new_name.is_some() && length >= MIN_LINES) || length >= MAX_LINES {
            pieces.push(piece(&lines, start, i, std::mem::take(&mut name), &path_words));
            start = i;
        }
        if let Some(new_name) = new_name {
            name = new_name;
        }
    }
    pieces.push(piece(&lines, start, lines.len(), name, &path_words));
    pieces
}

fn generated(path: &Path) -> bool {
    let name = path.file_name().unwrap_or_default().to_string_lossy().to_lowercase();
    name.contains(".min.") || name.contains("-lock.") || name.ends_with(".lock") || name.ends_with(".svg") || name.ends_with(".log") || name.ends_with(".csv")
}

fn relative(root: &Path, path: &Path) -> String {
    path.strip_prefix(root).unwrap_or(path).to_string_lossy().replace('\\', "/")
}

impl Index {
    fn refresh(&mut self, root: &Path) {
        if self.root != root {
            *self = Self { root: root.into(), files: HashMap::new() };
        }
        let mut found = Vec::new();
        collect_files(root, &mut found);
        found.retain(|path| !generated(path));
        found.truncate(MAX_FILES);
        let known = &self.files;
        let changed: Vec<(PathBuf, File)> = found
            .par_iter()
            .filter_map(|path| {
                let info = fs::metadata(path).ok()?;
                let (modified, size) = (info.modified().ok(), info.len());
                if known.get(path).is_some_and(|f| f.modified == modified && f.size == size) {
                    return None;
                }
                let text = if size <= MAX_FILE_BYTES { fs::read(path).ok()? } else { Vec::new() };
                Some((path.clone(), File { modified, size, pieces: split(&String::from_utf8_lossy(&text), &relative(root, path)) }))
            })
            .collect();
        let still: HashSet<PathBuf> = found.into_iter().collect();
        self.files.retain(|path, _| still.contains(path));
        self.files.extend(changed);
    }

    /// The best pieces, with how well each one matches.
    fn find(&self, query: &str, max: usize) -> Vec<(f32, &PathBuf, &Piece)> {
        let mut asked = Vec::new();
        each_word(query, |word| {
            if !asked.contains(&word) {
                asked.push(word);
            }
        });
        let all: Vec<(&PathBuf, &Piece)> = self.files.iter().flat_map(|(path, file)| file.pieces.iter().map(move |p| (path, p))).collect();
        if asked.is_empty() || all.is_empty() {
            return Vec::new();
        }
        let count = |piece: &Piece, word: u32| piece.words.binary_search_by_key(&word, |(w, _)| *w).map_or(0.0, |at| piece.words[at].1);
        let total = all.len() as f32;
        let average = all.iter().map(|(_, p)| p.length).sum::<f32>() / total;
        let rarity: Vec<f32> = asked
            .par_iter()
            .map(|word| {
                let with = all.iter().filter(|(_, p)| count(p, *word) > 0.0).count() as f32;
                (1.0 + (total - with + 0.5) / (with + 0.5)).ln()
            })
            .collect();
        let mut ranked: Vec<(f32, &PathBuf, &Piece)> = all
            .par_iter()
            .filter_map(|(path, piece)| {
                let score: f32 = asked
                    .iter()
                    .zip(&rarity)
                    .map(|(word, rare)| {
                        let n = count(piece, *word);
                        rare * n * 2.2 / (n + 1.2 * (0.25 + 0.75 * piece.length / average.max(1.0)))
                    })
                    .sum();
                (score > 0.0).then_some((score, *path, *piece))
            })
            .collect();
        ranked.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then_with(|| (a.1, a.2.start).cmp(&(b.1, b.2.start))));
        let mut per_file: HashMap<&PathBuf, usize> = HashMap::new();
        ranked.retain(|(_, path, _)| {
            let seen = per_file.entry(path).or_default();
            *seen += 1;
            *seen <= PER_FILE
        });
        ranked.truncate(max);
        ranked
    }
}

/// Places in the project about something. With `text`, each one brings the start of its code.
#[tauri::command(async)]
pub fn code_find(root_path: PathBuf, query: String, max: usize, text: bool) -> Value {
    let mut index = INDEX.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    index.refresh(&root_path);
    let found = index.find(&query, max).into_iter().map(|(score, path, piece)| {
        let shown = text.then(|| {
            let content = fs::read(path).unwrap_or_default();
            let content = String::from_utf8_lossy(&content);
            let lines = content.lines().skip(piece.start - 1).take((piece.end + 1 - piece.start).min(PREVIEW_LINES));
            lines.collect::<Vec<_>>().join("\n")
        });
        json!({ "path": relative(&root_path, path), "start": piece.start, "end": piece.end, "name": piece.name, "score": score, "text": shown })
    });
    json!({ "places": found.collect::<Vec<_>>(), "files": index.files.len() })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn index(files: &[(&str, &str)]) -> Index {
        let file = |(path, text): &(&str, &str)| (PathBuf::from(path), File { modified: None, size: 0, pieces: split(text, path) });
        Index { root: PathBuf::new(), files: files.iter().map(file).collect() }
    }

    #[test]
    fn words_of_identifiers() {
        let mut words = Vec::new();
        each_word("getUserNames HTTPServer", |w| words.push(w));
        for word in ["get", "user", "name", "http", "server"] {
            assert!(words.contains(&hash(&stem(word))), "{word}");
        }
        assert_eq!(stem("Sesión"), "sesion");
        assert_eq!(stem("loading"), stem("load"));
    }

    #[test]
    fn finds_by_what_it_is_about() {
        let filler = "    let value = compute(value);\n".repeat(12);
        let auth = format!("export function checkPassword(user) {{\n  // compares the hash of the login\n{filler}}}\n\nexport function drawButton() {{\n{filler}}}\n");
        let index = index(&[("src/auth.ts", &auth), ("src/chart.ts", &format!("export function drawChart() {{\n{filler}}}\n"))]);
        let found = index.find("where are user passwords verified on login", 5);
        assert_eq!((found[0].1.to_str().unwrap(), found[0].2.name.as_str(), found[0].2.start), ("src/auth.ts", "checkPassword", 1));
        assert!(index.find("zzz", 5).is_empty());
    }

    #[test]
    fn minified_files_are_left_out() {
        assert!(split(&"a".repeat(5000), "x.js").is_empty());
    }
}
