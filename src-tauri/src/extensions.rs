//! Themes and snippets made for VS Code, from Open VSX (its open registry) or from a .vsix file.
//! Only their data files are kept: the code an extension may bring is never written to disk.

use serde_json::{json, Value};
use std::fs;
use std::io::{Cursor, Error, Read, Result as IoResult};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::WebviewWindow;
use tauri_plugin_dialog::DialogExt;

const REGISTRY: &str = "https://open-vsx.org/api";
const MAX_DOWNLOAD: u64 = 40 * 1024 * 1024;
const MAX_FILE: u64 = 5 * 1024 * 1024;
const MAX_TOTAL: usize = 60 * 1024 * 1024;

fn folder() -> PathBuf {
    crate::config::config_dir().join("extensions")
}

/// "publisher.name" also names a folder, so nothing else may be in it.
fn valid_id(id: &str) -> bool {
    id.len() < 200 && id.contains('.') && !id.starts_with('.') && !id.ends_with('.') && !id.contains("..") && id.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))
}

/// A path written in an extension, if it stays inside of it.
fn inside(path: &str) -> Option<PathBuf> {
    let mut clean = PathBuf::new();
    for part in Path::new(&path.replace('\\', "/")).components() {
        match part {
            Component::Normal(name) if !name.to_string_lossy().contains(':') => clean.push(name),
            Component::CurDir => {}
            Component::ParentDir if clean.pop() => {}
            _ => return None,
        }
    }
    (!clean.as_os_str().is_empty()).then_some(clean)
}

fn is_data(path: &Path) -> bool {
    let name = path.to_string_lossy().to_lowercase();
    (name.ends_with(".json") || name.ends_with(".code-snippets") || name.ends_with(".jsonc")) && !name.contains("node_modules")
}

/// Unpacks a .vsix (a zip whose content is in "extension/") and returns its id.
fn unpack(vsix: &[u8], into: &Path) -> IoResult<String> {
    let unsupported = || Error::other("t:extensions.unsupported");
    let mut zip = zip::ZipArchive::new(Cursor::new(vsix)).map_err(|_| unsupported())?;
    let mut files = Vec::new();
    let mut total = 0;
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(Error::other)?;
        let Some(path) = entry.name().strip_prefix("extension/").and_then(inside).filter(|p| is_data(p)) else { continue };
        let mut data = Vec::new();
        entry.take(MAX_FILE + 1).read_to_end(&mut data)?;
        total += data.len();
        if data.len() as u64 > MAX_FILE {
            continue;
        }
        if total > MAX_TOTAL {
            return Err(unsupported());
        }
        files.push((path, data));
    }
    let manifest = files.iter().find(|(path, _)| path == Path::new("package.json")).and_then(|(_, data)| parse(data)).ok_or_else(unsupported)?;
    let has = |kind: &str| manifest["contributes"][kind].as_array().is_some_and(|list| !list.is_empty());
    let id = format!("{}.{}", manifest["publisher"].as_str().unwrap_or_default(), manifest["name"].as_str().unwrap_or_default());
    if !valid_id(&id) || !(has("themes") || has("snippets")) {
        return Err(unsupported());
    }
    let target = into.join(&id);
    if target.exists() {
        fs::remove_dir_all(&target)?;
    }
    for (path, data) in files {
        let file = target.join(path);
        fs::create_dir_all(file.parent().unwrap())?;
        fs::write(file, data)?;
    }
    Ok(id)
}

fn parse(data: &[u8]) -> Option<Value> {
    serde_json::from_str(String::from_utf8_lossy(data).trim_start_matches('\u{feff}')).ok()
}

fn answer(result: IoResult<String>) -> Value {
    match result {
        Ok(id) => json!({ "success": true, "id": id }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

async fn get(url: reqwest::Url) -> IoResult<Vec<u8>> {
    let offline = |_| Error::other("t:extensions.offline");
    let mut response = crate::ai::client().get(url).timeout(Duration::from_secs(60)).send().await.and_then(|r| r.error_for_status()).map_err(offline)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(offline)? {
        body.extend_from_slice(&chunk);
        if body.len() as u64 > MAX_DOWNLOAD {
            return Err(Error::other("t:extensions.unsupported"));
        }
    }
    Ok(body)
}

/// `category` is "Themes" or "Snippets".
#[tauri::command]
pub async fn ext_search(query: String, category: String) -> Result<Value, ()> {
    let params = [("query", query.as_str()), ("category", &category), ("size", "30"), ("sortBy", if query.is_empty() { "downloadCount" } else { "relevance" })];
    let url = reqwest::Url::parse_with_params(&format!("{REGISTRY}/-/search"), params).unwrap();
    Ok(match get(url).await.map(|body| parse(&body)) {
        Ok(Some(mut found)) => json!({ "success": true, "extensions": found["extensions"].take() }),
        Ok(None) => json!({ "success": false, "error": "t:extensions.offline" }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

#[tauri::command]
pub async fn ext_install(id: String) -> Result<Value, ()> {
    let install = async {
        let (publisher, name) = id.split_once('.').filter(|_| valid_id(&id)).ok_or_else(|| Error::other("t:extensions.unsupported"))?;
        let details = get(reqwest::Url::parse(&format!("{REGISTRY}/{publisher}/{name}")).map_err(Error::other)?).await?;
        let details = parse(&details).unwrap_or_default();
        let url = details["files"]["download"].as_str().and_then(|u| reqwest::Url::parse(u).ok()).filter(|u| u.scheme() == "https");
        unpack(&get(url.ok_or_else(|| Error::other("t:extensions.offline"))?).await?, &folder())
    };
    Ok(answer(install.await))
}

#[tauri::command(async)]
pub fn ext_install_file(path: PathBuf) -> Value {
    answer(fs::read(path).and_then(|vsix| unpack(&vsix, &folder())))
}

#[tauri::command(async)]
pub fn ext_pick_file(window: WebviewWindow) -> Value {
    let picked = window.dialog().file().set_parent(&window).add_filter("VSIX", &["vsix"]).blocking_pick_file();
    json!({ "path": picked.and_then(|p| p.into_path().ok()) })
}

/// Every installed extension's package.json, with its texts in English if it keeps them apart.
#[tauri::command(async)]
pub fn ext_list() -> Value {
    let read = |file: PathBuf| fs::read(file).ok().and_then(|data| parse(&data));
    let list: Vec<Value> = fs::read_dir(folder())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|dir| {
            let manifest = read(dir.path().join("package.json"))?;
            Some(json!({ "id": dir.file_name().to_string_lossy(), "manifest": manifest, "texts": read(dir.path().join("package.nls.json")) }))
        })
        .collect();
    json!({ "extensions": list })
}

#[tauri::command(async)]
pub fn ext_read(id: String, path: String) -> Value {
    let file = inside(&path).filter(|p| valid_id(&id) && is_data(p)).map(|p| folder().join(&id).join(p));
    match file.ok_or_else(|| Error::other(path)).and_then(fs::read) {
        Ok(data) => json!({ "success": true, "content": String::from_utf8_lossy(&data).trim_start_matches('\u{feff}') }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

#[tauri::command(async)]
pub fn ext_remove(id: String) -> Value {
    if !valid_id(&id) {
        return json!({ "success": false });
    }
    answer(fs::remove_dir_all(folder().join(&id)).map(|()| id))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn vsix(files: &[(&str, &str)]) -> Vec<u8> {
        let mut zip = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, text) in files {
            zip.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(text.as_bytes()).unwrap();
        }
        zip.finish().unwrap().into_inner()
    }

    #[test]
    fn only_data_is_unpacked_and_nothing_escapes() {
        let dir = std::env::temp_dir().join(format!("codegravity-ext-{}", std::process::id()));
        let manifest = r#"{"publisher":"a","name":"b","contributes":{"themes":[{"path":"./t.json"}]}}"#;
        let made = vsix(&[("extension/package.json", manifest), ("extension/t.json", "{}"), ("extension/main.js", "x"), ("extension/../../out.json", "{}"), ("other.json", "{}")]);
        assert_eq!(unpack(&made, &dir).unwrap(), "a.b");
        let mut left: Vec<_> = fs::read_dir(dir.join("a.b")).unwrap().map(|f| f.unwrap().file_name()).collect();
        left.sort();
        assert_eq!(left, ["package.json", "t.json"]);
        assert!(!dir.parent().unwrap().join("out.json").exists());
        let code = vsix(&[("extension/package.json", r#"{"publisher":"a","name":"c","main":"x.js"}"#)]);
        assert!(unpack(&code, &dir).is_err() && !dir.join("a.c").exists());
        let evil = vsix(&[("extension/package.json", &manifest.replace("\"a\"", "\"../x\""))]);
        assert!(unpack(&evil, &dir).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ids_and_paths_stay_inside() {
        assert!(valid_id("dracula-theme.theme-dracula") && !valid_id("..") && !valid_id("a/b.c") && !valid_id("a..b") && !valid_id("ab"));
        assert_eq!(inside("./themes/../a.json"), Some("a.json".into()));
        assert!(inside("../a.json").is_none() && inside("/a.json").is_none() && inside("C:/a.json").is_none() && inside("..\\a.json").is_none());
    }
}
