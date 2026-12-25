//! Extensions made for VS Code, from Open VSX (its open registry) or from a .vsix file. One that
//! runs code (see `host.rs`) is only unpacked whole when the user has agreed to it; of any other,
//! only its data files are kept: themes, snippets, languages, key bindings.

use serde_json::{json, Value};
use std::fs;
use std::io::{BufReader, Cursor, Error, Read, Result as IoResult, Seek, Write};
use std::path::{Component, Path, PathBuf};
use std::time::Duration;
use tauri::{ipc::Channel, WebviewWindow};
use tauri_plugin_dialog::DialogExt;

const REGISTRY: &str = "https://open-vsx.org/api";
const MAX_ANSWER: u64 = 40 * 1024 * 1024;
const MAX_FILE: u64 = 5 * 1024 * 1024;
const MAX_TOTAL: usize = 60 * 1024 * 1024;
/// For the ones with code, which may bring whole programs: Codex takes 1.3 GB.
const MAX_CODE: u64 = 4 * 1024 * 1024 * 1024;

/// Tests bring their own registry.
fn address() -> String {
    std::env::var("CODEGRAVITY_REGISTRY").unwrap_or_else(|_| REGISTRY.into())
}

pub fn folder() -> PathBuf {
    crate::config::config_dir().join("extensions")
}

/// What each extension with code saves. Apart, so that it's still there after an update.
pub fn data_folder() -> PathBuf {
    crate::config::config_dir().join("extension-data")
}

/// "publisher.name" also names a folder, so nothing else may be in it.
pub fn valid_id(id: &str) -> bool {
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

/// The pictures and fonts of an icon theme.
fn is_picture(path: &Path) -> bool {
    path.extension().is_some_and(|e| ["svg", "png", "woff", "woff2", "ttf"].contains(&e.to_string_lossy().to_lowercase().as_str()))
}

/// What this app takes from an extension without running its code.
const DATA_KINDS: [&str; 9] = ["themes", "snippets", "iconThemes", "languages", "grammars", "keybindings", "jsonValidation", "colors", "configurationDefaults"];

/// Whether it brings something that works without running its code.
fn has_data(manifest: &Value) -> bool {
    DATA_KINDS.iter().any(|kind| match &manifest["contributes"][kind] {
        Value::Array(list) => !list.is_empty(),
        Value::Object(fields) => !fields.is_empty(),
        _ => false,
    })
}

/// The other extensions it asks for: the ones it can't work without, or the ones it's a pack of.
fn others(manifest: &Value, field: &str) -> Vec<String> {
    manifest[field].as_array().into_iter().flatten().filter_map(Value::as_str).filter(|id| valid_id(id)).map(Into::into).collect()
}

fn is_data(path: &Path) -> bool {
    let name = path.to_string_lossy().to_lowercase();
    [".json", ".jsonc", ".code-snippets", ".tmlanguage", ".tmtheme", ".plist"].iter().any(|ending| name.ends_with(ending)) && !name.contains("node_modules")
}

fn unsupported() -> Error {
    Error::other("t:extensions.unsupported")
}

fn is_pack(manifest: &Value) -> bool {
    !others(manifest, "extensionPack").is_empty()
}

fn runs_code(manifest: &Value) -> bool {
    manifest["main"].as_str().is_some_and(|main| !main.is_empty())
}

/// Unpacks a .vsix (a zip whose content is in "extension/") and returns its id.
fn unpack(vsix: impl Read + Seek, into: &Path) -> IoResult<String> {
    let mut zip = zip::ZipArchive::new(vsix).map_err(|_| unsupported())?;
    let manifest = manifest_of(&mut zip)?;
    let pictures = manifest["contributes"]["iconThemes"].is_array();
    let mut files = Vec::new();
    let mut total = 0;
    for i in 0..zip.len() {
        let entry = zip.by_index(i).map_err(Error::other)?;
        let Some(path) = entry.name().strip_prefix("extension/").and_then(inside).filter(|p| is_data(p) || (pictures && is_picture(p))) else { continue };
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
    let id = format!("{}.{}", manifest["publisher"].as_str().unwrap_or_default(), manifest["name"].as_str().unwrap_or_default());
    if !valid_id(&id) || !(has_data(&manifest) || is_pack(&manifest)) {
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

/// Unpacks all of a .vsix that runs code, first apart: half an extension must never take the place of a whole one.
fn unpack_code(vsix: impl Read + Seek, into: &Path, on_progress: &dyn Fn(u64, u64)) -> IoResult<String> {
    let mut zip = zip::ZipArchive::new(vsix).map_err(|_| unsupported())?;
    let manifest = manifest_of(&mut zip)?;
    let id = format!("{}.{}", manifest["publisher"].as_str().unwrap_or_default(), manifest["name"].as_str().unwrap_or_default());
    if !valid_id(&id) || !runs_code(&manifest) {
        return Err(unsupported());
    }
    let part = into.join(format!("{id}~"));
    if part.exists() {
        fs::remove_dir_all(&part)?;
    }
    let (count, mut left) = (zip.len(), MAX_CODE);
    let unpacked = (0..count).try_for_each(|i| {
        let entry = zip.by_index(i).map_err(Error::other)?;
        let Some(path) = entry.name().strip_prefix("extension/").and_then(inside) else { return Ok(()) };
        let target = part.join(path);
        if entry.is_dir() {
            return fs::create_dir_all(target);
        }
        fs::create_dir_all(target.parent().unwrap())?;
        #[cfg(unix)]
        let mode = entry.unix_mode();
        let mut file = fs::File::create(&target)?;
        // One byte over the limit is enough to know, whatever size the zip says it has.
        let written = std::io::copy(&mut entry.take(left + 1), &mut file)?;
        left = left.checked_sub(written).ok_or_else(unsupported)?;
        #[cfg(unix)]
        if let Some(mode) = mode {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&target, fs::Permissions::from_mode(mode & 0o777))?;
        }
        if i % 50 == 0 {
            on_progress(i as u64, count as u64);
        }
        Ok(())
    });
    let target = into.join(&id);
    let placed = unpacked.and_then(|()| if target.exists() { fs::remove_dir_all(&target) } else { Ok(()) }).and_then(|()| fs::rename(&part, &target));
    if placed.is_err() {
        let _ = fs::remove_dir_all(&part);
    }
    placed.map(|()| id)
}

fn manifest_of(zip: &mut zip::ZipArchive<impl Read + Seek>) -> IoResult<Value> {
    let mut data = Vec::new();
    zip.by_name("extension/package.json").map_err(|_| unsupported())?.take(MAX_FILE).read_to_end(&mut data)?;
    parse(&data).ok_or_else(unsupported)
}

/// Downloads to a file, telling how much is done.
pub async fn download(url: reqwest::Url, to: &Path, on_progress: &Channel<Value>) -> IoResult<()> {
    let offline = |_| Error::other("t:extensions.offline");
    let mut response = crate::ai::client().get(url).send().await.and_then(|r| r.error_for_status()).map_err(offline)?;
    let total = response.content_length();
    let mut file = fs::File::create(to)?;
    let (mut done, mut told) = (0u64, 0u64);
    // There's no limit for the whole, which may take minutes: only for a silence.
    while let Some(chunk) = tokio::time::timeout(Duration::from_secs(60), response.chunk()).await.map_err(|_| Error::other("t:extensions.offline"))?.map_err(offline)? {
        file.write_all(&chunk)?;
        done += chunk.len() as u64;
        if done > MAX_CODE {
            return Err(unsupported());
        }
        // Often enough for the percentage to move, and no more.
        if done - told > (total.unwrap_or(u64::MAX) / 100).min(1024 * 1024) {
            told = done;
            let _ = on_progress.send(json!({ "stage": "download", "done": done, "total": total }));
        }
    }
    Ok(())
}

pub async fn get(url: reqwest::Url) -> IoResult<Vec<u8>> {
    let offline = |_| Error::other("t:extensions.offline");
    let mut response = crate::ai::client().get(url).timeout(Duration::from_secs(60)).send().await.and_then(|r| r.error_for_status()).map_err(offline)?;
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(offline)? {
        body.extend_from_slice(&chunk);
        if body.len() as u64 > MAX_ANSWER {
            return Err(Error::other("t:extensions.unsupported"));
        }
    }
    Ok(body)
}

/// Without the ones that call themselves themes but bring nothing that can be used here. The
/// registry's list doesn't tell, so each one's package.json is looked at, all of them at once.
async fn usable(extensions: Value) -> Value {
    let Value::Array(mut list) = extensions else { return extensions };
    let mut looks = tokio::task::JoinSet::new();
    for (i, extension) in list.iter().enumerate() {
        let address = format!("{}/{}/file/package.json", extension["url"].as_str().unwrap_or_default(), extension["version"].as_str().unwrap_or_default());
        let Ok(url) = reqwest::Url::parse(&address) else { continue };
        looks.spawn(async move { (i, tokio::time::timeout(Duration::from_secs(4), get(url)).await.ok().and_then(Result::ok).and_then(|body| parse(&body))) });
    }
    let mut useless = Vec::new();
    while let Some(look) = looks.join_next().await {
        // One that can't be looked at stays in the list.
        if let Ok((i, Some(manifest))) = look {
            if !has_data(&manifest) && !runs_code(&manifest) && !is_pack(&manifest) {
                useless.push(i);
            }
        }
    }
    let mut i = 0;
    list.retain(|_| { i += 1; !useless.contains(&(i - 1)) });
    Value::Array(list)
}

/// `category` is "Themes", "Snippets" or, for every one, empty.
#[tauri::command]
pub async fn ext_search(query: String, category: String) -> Result<Value, ()> {
    let mut params = vec![("query", query.as_str()), ("size", "30"), ("sortBy", if query.is_empty() { "downloadCount" } else { "relevance" })];
    if !category.is_empty() {
        params.push(("category", &category));
    }
    let url = reqwest::Url::parse_with_params(&format!("{}/-/search", address()), params).unwrap();
    Ok(match get(url).await.map(|body| parse(&body)) {
        Ok(Some(mut found)) => {
            let mut extensions = found["extensions"].take();
            if category == "Themes" {
                extensions = usable(extensions).await;
            }
            json!({ "success": true, "extensions": extensions })
        }
        Ok(None) => json!({ "success": false, "error": "t:extensions.offline" }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

/// What the registry says about an extension, and where its file for this computer is.
async fn registry(id: &str) -> IoResult<(Value, reqwest::Url)> {
    let (publisher, name) = id.split_once('.').filter(|_| valid_id(id)).ok_or_else(unsupported)?;
    let mut details = Value::Null;
    let mut link = String::new();
    let registry = address();
    for target in [format!("/{PLATFORM}"), String::new()] {
        let Ok(body) = get(reqwest::Url::parse(&format!("{registry}/{publisher}/{name}{target}")).map_err(Error::other)?).await else { continue };
        details = parse(&body).unwrap_or_default();
        if let Some(url) = details["files"]["download"].as_str() {
            link = url.into();
            break;
        }
    }
    let local = registry != REGISTRY;
    let url = reqwest::Url::parse(&link).ok().filter(|u| u.scheme() == "https" || local).ok_or_else(|| Error::other("t:extensions.offline"))?;
    Ok((details, url))
}

const PLATFORM: &str = match (cfg!(windows), cfg!(target_os = "macos"), cfg!(target_arch = "aarch64")) {
    (true, _, false) => "win32-x64",
    (true, _, true) => "win32-arm64",
    (_, true, false) => "darwin-x64",
    (_, true, true) => "darwin-arm64",
    (_, _, false) => "linux-x64",
    _ => "linux-arm64",
};

/// What the user has to know before installing: whether it runs code, who made it and its size.
#[tauri::command]
pub async fn ext_details(id: String) -> Result<Value, ()> {
    let look = async {
        let (details, url) = registry(&id).await?;
        let manifest = match details["files"]["manifest"].as_str().and_then(|u| reqwest::Url::parse(u).ok()) {
            Some(manifest) => parse(&get(manifest).await?).unwrap_or_default(),
            None => Value::Null,
        };
        let size = crate::ai::client().head(url).timeout(Duration::from_secs(20)).send().await.ok().and_then(|r| r.headers().get("content-length")?.to_str().ok()?.parse::<u64>().ok());
        IoResult::Ok(json!({ "success": true, "code": runs_code(&manifest), "data": has_data(&manifest), "needs": others(&manifest, "extensionDependencies"), "pack": others(&manifest, "extensionPack"), "name": details["displayName"], "version": details["version"], "publisher": details["namespace"], "id": id, "verified": details["verified"], "size": size }))
    };
    Ok(look.await.unwrap_or_else(|err| json!({ "success": false, "error": err.to_string() })))
}

#[tauri::command(async)]
pub fn ext_details_file(path: PathBuf) -> Value {
    let look = || {
        let file = fs::File::open(&path)?;
        let size = file.metadata()?.len();
        let manifest = manifest_of(&mut zip::ZipArchive::new(BufReader::new(file)).map_err(|_| unsupported())?)?;
        let id = format!("{}.{}", manifest["publisher"].as_str().unwrap_or_default(), manifest["name"].as_str().unwrap_or_default());
        IoResult::Ok(json!({ "success": true, "code": runs_code(&manifest), "data": has_data(&manifest), "needs": others(&manifest, "extensionDependencies"), "pack": others(&manifest, "extensionPack"), "id": id, "name": manifest["displayName"], "version": manifest["version"], "publisher": manifest["publisher"], "verified": false, "size": size }))
    };
    look().unwrap_or_else(|err| json!({ "success": false, "error": err.to_string() }))
}

/// `code` says that the user agreed to let it run. Without it, nothing that could run is kept.
#[tauri::command]
pub async fn ext_install(id: String, code: bool, on_progress: Channel<Value>) -> Result<Value, ()> {
    let install = async {
        let (_, url) = registry(&id).await?;
        if !code {
            return unpack(Cursor::new(get(url).await?), &folder());
        }
        fs::create_dir_all(folder())?;
        let file = folder().join(format!("{id}.vsix~"));
        let result = match download(url, &file, &on_progress).await {
            Ok(()) => install_file(file.clone(), true, on_progress).await,
            Err(err) => Err(err),
        };
        let _ = fs::remove_file(file);
        result
    };
    Ok(answer(install.await))
}

async fn install_file(path: PathBuf, code: bool, on_progress: Channel<Value>) -> IoResult<String> {
    let work = move || {
        let file = BufReader::new(fs::File::open(path)?);
        if !code {
            return unpack(file, &folder());
        }
        unpack_code(file, &folder(), &|done, total| {
            let _ = on_progress.send(json!({ "stage": "unpack", "done": done, "total": total }));
        })
    };
    tokio::task::spawn_blocking(work).await.map_err(Error::other)?
}

#[tauri::command]
pub async fn ext_install_file(path: PathBuf, code: bool, on_progress: Channel<Value>) -> Result<Value, ()> {
    Ok(answer(install_file(path, code, on_progress).await))
}

#[tauri::command(async)]
pub fn ext_pick_file(window: WebviewWindow) -> Value {
    let picked = window.dialog().file().set_parent(&window).add_filter("VSIX", &["vsix"]).blocking_pick_file();
    json!({ "path": picked.and_then(|p| p.into_path().ok()) })
}

/// A picture or a font of an extension, as a data address.
#[tauri::command(async)]
pub fn ext_icon(id: String, path: String) -> Option<String> {
    use base64::{prelude::BASE64_STANDARD, Engine};
    let file = inside(&path).filter(|_| valid_id(&id)).map(|p| folder().join(&id).join(p))?;
    let kind = match file.extension()?.to_str()?.to_lowercase().as_str() {
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        _ => return None,
    };
    let data = fs::File::open(file).and_then(|f| { let mut data = Vec::new(); f.take(MAX_FILE).read_to_end(&mut data).map(|_| data) }).ok()?;
    Some(format!("data:{kind};base64,{}", BASE64_STANDARD.encode(data)))
}

/// Every installed extension's package.json, with its texts in `language` if it brings them.
#[tauri::command(async)]
pub fn ext_list(language: String) -> Value {
    let language = match language.as_str() {
        "zh" => "zh-cn",
        "pt" => "pt-br",
        other => other,
    };
    let read = |file: PathBuf| fs::read(file).ok().and_then(|data| parse(&data));
    let list: Vec<Value> = fs::read_dir(folder())
        .into_iter()
        .flatten()
        .flatten()
        .filter_map(|dir| {
            let manifest = read(dir.path().join("package.json"))?;
            // One that is still being unpacked, or that was left halfway.
            if !valid_id(&dir.file_name().to_string_lossy()) {
                return None;
            }
            // Extensions installed by versions before 0.5 have no code on disk.
            let code = manifest["main"].as_str().and_then(inside).map(|main| dir.path().join(main));
            let code = code.is_some_and(|main| main.is_file() || main.with_file_name(format!("{}.js", main.file_name().unwrap_or_default().to_string_lossy())).is_file());
            let mut texts = read(dir.path().join("package.nls.json")).unwrap_or_else(|| json!({}));
            if let (Value::Object(all), Some(Value::Object(own))) = (&mut texts, read(dir.path().join(format!("package.nls.{language}.json")))) {
                all.extend(own);
            }
            Some(json!({ "code": code, "id": dir.file_name().to_string_lossy(), "manifest": manifest, "texts": texts }))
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
        assert_eq!(unpack(Cursor::new(made), &dir).unwrap(), "a.b");
        let mut left: Vec<_> = fs::read_dir(dir.join("a.b")).unwrap().map(|f| f.unwrap().file_name()).collect();
        left.sort();
        assert_eq!(left, ["package.json", "t.json"]);
        assert!(!dir.parent().unwrap().join("out.json").exists());
        let code = vsix(&[("extension/package.json", r#"{"publisher":"a","name":"c","main":"x.js"}"#)]);
        assert!(unpack(Cursor::new(&code), &dir).is_err() && !dir.join("a.c").exists());
        let evil = vsix(&[("extension/package.json", &manifest.replace("\"a\"", "\"../x\""))]);
        assert!(unpack(Cursor::new(evil), &dir).is_err());
        let pack = vsix(&[("extension/package.json", r#"{"publisher":"a","name":"p","extensionPack":["a.b"]}"#)]);
        assert_eq!(unpack(Cursor::new(pack), &dir).unwrap(), "a.p");
        assert_eq!(unpack_code(Cursor::new(&code), &dir, &|_, _| {}).unwrap(), "a.c");
        let sly = vsix(&[("extension/package.json", r#"{"publisher":"a","name":"d","main":"x.js"}"#), ("extension/x.js", "1"), ("extension/../../sly.js", "x")]);
        assert_eq!(unpack_code(Cursor::new(sly), &dir, &|_, _| {}).unwrap(), "a.d");
        assert!(dir.join("a.d/x.js").exists() && !dir.join("a.d~").exists() && !dir.join("sly.js").exists() && !dir.parent().unwrap().join("sly.js").exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn ids_and_paths_stay_inside() {
        assert!(valid_id("dracula-theme.theme-dracula") && !valid_id("..") && !valid_id("a/b.c") && !valid_id("a..b") && !valid_id("ab"));
        assert_eq!(inside("./themes/../a.json"), Some("a.json".into()));
        assert!(inside("../a.json").is_none() && inside("/a.json").is_none() && inside("C:/a.json").is_none() && inside("..\\a.json").is_none());
    }
}
