//! Settings file (`~/.codegravity/config.json`) and the dialogs that pick files and folders.

use crate::secrets;
use base64::{engine::general_purpose::STANDARD, Engine};
use serde_json::{json, Map, Value};
use std::fs;
use std::io::Result as IoResult;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::WebviewWindow;
use tauri_plugin_dialog::DialogExt;

type Config = Map<String, Value>;

pub fn home_dir() -> PathBuf {
    let var = if cfg!(windows) { "USERPROFILE" } else { "HOME" };
    std::env::var_os(var).map(PathBuf::from).unwrap_or_default()
}

/// Where settings and caches live. CODEGRAVITY_CONFIG_DIR lets tests run against a throwaway profile.
pub fn config_dir() -> PathBuf {
    match std::env::var_os("CODEGRAVITY_CONFIG_DIR") {
        Some(dir) if !dir.is_empty() => dir.into(),
        _ => home_dir().join(".codegravity"),
    }
}

pub fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Write-then-rename, so a crash midway can't leave a half-written file (and lose every API key).
pub fn write_atomic(path: &Path, data: &[u8]) -> IoResult<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let mut tmp = path.as_os_str().to_owned();
    tmp.push(".tmp");
    fs::write(&tmp, data)?;
    // What this writes is private; without a keyring it may hold keys as they are.
    #[cfg(unix)]
    fs::set_permissions(&tmp, std::os::unix::fs::PermissionsExt::from_mode(0o600))?;
    // An antivirus or a backup program can be holding the file, sometimes for a second or two. Giving up
    // loses what the user just chose: insist for about five. 32 is Windows' "in use by another process".
    let held = |err: &std::io::Error| err.kind() == std::io::ErrorKind::PermissionDenied || (cfg!(windows) && err.raw_os_error() == Some(32));
    for wait in [20, 40, 80, 160, 300, 400, 500, 500, 500, 500, 500, 500, 500, 500] {
        match fs::rename(&tmp, path) {
            Err(err) if held(&err) => std::thread::sleep(std::time::Duration::from_millis(wait)),
            done => return done,
        }
    }
    fs::rename(&tmp, path)
}

/// API keys never hit the disk in plain text when the system offers encryption: they are moved
/// into an opaque `secrets` blob that only this user on this computer can decrypt.
fn encode_for_disk(mut config: Config) -> Config {
    let mut plain = Config::new();
    plain.insert("apiKeys".into(), config.shift_remove("apiKeys").unwrap_or_else(|| json!({})));
    if let Some(key) = config.shift_remove("apiKey") {
        plain.insert("apiKey".into(), key);
    }
    // Their addresses, commands and variables usually carry tokens.
    if let Some(servers) = config.shift_remove("mcpServers") {
        plain.insert("mcpServers".into(), servers);
    }
    config.shift_remove("secrets");
    match secrets::encrypt(Value::Object(plain.clone()).to_string().as_bytes()) {
        Some(data) => {
            config.insert("secrets".into(), json!({ "v": 2, "data": STANDARD.encode(data) }));
        }
        None => config.extend(plain),
    }
    config
}

struct Decoded {
    config: Config,
    /// The file should be written again, with its keys in the current encrypted form.
    outdated: bool,
}

fn decode_from_disk(mut stored: Config) -> Decoded {
    let Some(blob) = stored.shift_remove("secrets") else {
        let outdated = stored.contains_key("apiKeys") || stored.contains_key("apiKey");
        return Decoded { config: stored, outdated };
    };
    let from_electron = blob["v"].as_u64() == Some(1);
    let plain = blob["data"].as_str().and_then(|data| STANDARD.decode(data).ok()).and_then(|data| {
        if from_electron { secrets::decrypt_electron(&data) } else { secrets::decrypt(&data) }
    });
    match plain.and_then(|p| serde_json::from_slice::<Config>(&p).ok()) {
        Some(keys) => {
            stored.extend(keys);
            Decoded { config: stored, outdated: from_electron }
        }
        // Encrypted by another user or computer (e.g. a copied config): keep everything else, drop the keys.
        None => {
            stored.insert("apiKeys".into(), json!({}));
            Decoded { config: stored, outdated: false }
        }
    }
}

fn config_path() -> PathBuf {
    config_dir().join("config.json")
}

fn old_version_copy() -> PathBuf {
    config_dir().join("config.v0.1.json")
}

fn write_config(mut config: Config) -> IoResult<()> {
    config.insert("savedAt".into(), now_ms().into());
    let no_keys = config.get("apiKeys").and_then(Value::as_object).is_none_or(Map::is_empty);
    let mut stored = encode_for_disk(config);
    // The keyring couldn't be opened this time (locked, or the user said no): the keys that are
    // saved, which nobody could read, must still be there for the next one.
    if no_keys && !stored.contains_key("secrets") {
        if let Some(blob) = read_config(&config_path()).ok().and_then(|mut old| old.shift_remove("secrets")) {
            stored.insert("secrets".into(), blob);
        }
    }
    write_atomic(&config_path(), serde_json::to_string_pretty(&stored)?.as_bytes())
}

fn read_config(path: &Path) -> IoResult<Config> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

/// One-time move of ~/.antigravity/config.json (the app's former name), re-saved with encrypted keys.
fn migrate_legacy_config() -> IoResult<()> {
    let old_dir = home_dir().join(".antigravity");
    let old = old_dir.join("config.json");
    if std::env::var_os("CODEGRAVITY_CONFIG_DIR").is_some() || config_path().exists() || !old.exists() {
        return Ok(());
    }
    write_config(decode_from_disk(read_config(&old)?).config)?;
    // Only remove the old plain-text copy once the new file is confirmed readable.
    read_config(&config_path())?;
    fs::remove_file(&old)?;
    let _ = fs::remove_dir(old_dir); // fails, as intended, unless it is empty
    Ok(())
}

fn load() -> IoResult<Option<Config>> {
    migrate_legacy_config()?;
    let path = config_path();
    if !path.exists() {
        return Ok(None);
    }
    let stored = read_config(&path)?;
    let had_electron_secrets = stored.contains_key("secrets");
    let Decoded { config, outdated } = decode_from_disk(stored);
    if outdated {
        if had_electron_secrets {
            // Lets someone go back to version 0.1 with their keys. They stay encrypted in the copy.
            let _ = fs::copy(&path, old_version_copy());
        }
        // Not being able to update the file is no reason to refuse the settings in it.
        let _ = write_config(config.clone());
    }
    Ok(Some(config))
}

#[tauri::command(async)]
pub fn config_load() -> Value {
    match load() {
        Ok(config) => json!({ "success": true, "config": config }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

#[tauri::command(async)]
pub fn config_save(config: Config) -> Value {
    match write_config(config) {
        Ok(()) => json!({ "success": true, "path": config_path() }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

#[tauri::command(async)]
pub fn config_clear() -> Value {
    // It holds the same API keys.
    let _ = fs::remove_file(old_version_copy());
    match fs::remove_file(config_path()) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => json!({ "success": false, "error": err.to_string() }),
        _ => json!({ "success": true }),
    }
}

#[tauri::command(async)]
pub fn select_folder(window: WebviewWindow) -> Value {
    let picked = window.dialog().file().set_parent(&window).set_title("Select Workspace Folder").blocking_pick_folder();
    json!({ "success": true, "path": picked.and_then(|p| p.into_path().ok()) })
}

#[tauri::command(async)]
pub fn export_api_keys(window: WebviewWindow, payload: Value) -> Value {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export API Keys")
        .set_file_name("codegravity-api-keys.json")
        .add_filter("JSON", &["json"])
        .blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return json!({ "success": true, "path": null });
    };
    match serde_json::to_string_pretty(&payload).map_err(Into::into).and_then(|text| fs::write(&path, text)) {
        Ok(()) => json!({ "success": true, "path": path }),
        Err(err) => json!({ "success": false, "path": null, "error": err.to_string() }),
    }
}

#[tauri::command(async)]
pub fn import_api_keys(window: WebviewWindow) -> Value {
    let picked = window.dialog().file().set_parent(&window).set_title("Import API Keys").add_filter("JSON", &["json"]).blocking_pick_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return json!({ "success": true, "data": null });
    };
    let read = || -> IoResult<Value> {
        let raw = fs::read_to_string(path)?;
        Ok(serde_json::from_str(raw.trim_start_matches('\u{feff}'))?)
    };
    match read() {
        Ok(data) => json!({ "success": true, "data": data }),
        Err(err) => json!({ "success": false, "data": null, "error": err.to_string() }),
    }
}
