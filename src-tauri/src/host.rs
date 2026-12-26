//! Extensions that run code. Each one, with those it needs, gets its own Node process, which runs
//! `host/host.cjs`: that script gives them the `vscode` module and talks to the interface
//! (`src/extensions/host.ts`) through this module, with the same framing as a language server.

use crate::extensions::{data_folder, folder, valid_id};
use base64::{prelude::BASE64_STANDARD, Engine};
use serde_json::{json, Value};
use std::io::{Error, Result as IoResult};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{ipc::Channel, State, WebviewWindow};
use tauri_plugin_dialog::DialogExt;
use tokio::process::Command;

const SCRIPTS: [(&str, &str); 5] = [
    ("host.cjs", include_str!("../host/host.cjs")),
    ("languages.cjs", include_str!("../host/languages.cjs")),
    ("debug.cjs", include_str!("../host/debug.cjs")),
    ("git.cjs", include_str!("../host/git.cjs")),
    ("workbench.cjs", include_str!("../host/workbench.cjs")),
];
/// Older ones lack things that today's extensions count on.
const MIN_NODE: u32 = 20;
const NODE_SITE: &str = "https://nodejs.org/dist/latest-v24.x";

fn own_node() -> PathBuf {
    crate::config::config_dir().join("node").join(if cfg!(windows) { "node.exe" } else { "node" })
}

fn quiet(program: &Path) -> Command {
    let mut command = Command::new(program);
    command.stdin(Stdio::null()).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    command
}

async fn recent_enough(node: &Path) -> bool {
    let Ok(output) = quiet(node).arg("--version").output().await else { return false };
    let version = String::from_utf8_lossy(&output.stdout);
    version.trim().trim_start_matches('v').split('.').next().and_then(|n| n.parse::<u32>().ok()).is_some_and(|n| n >= MIN_NODE)
}

/// The computer's Node, or the one this app downloaded.
async fn find_node() -> Option<PathBuf> {
    let mut places: Vec<PathBuf> = std::env::var("CODEGRAVITY_NODE").ok().map(PathBuf::from).into_iter().collect();
    if places.is_empty() {
        places.extend(crate::lsp::find_program("node"));
        #[cfg(windows)]
        places.extend(std::env::var_os("ProgramFiles").map(|dir| Path::new(&dir).join("nodejs/node.exe")));
        places.push(own_node());
    }
    for place in places {
        if place.is_file() && recent_enough(&place).await {
            return Some(place);
        }
    }
    None
}

/// Downloads Node's official program, checked against the list of sums that Node publishes.
#[tauri::command]
pub async fn node_install(on_progress: Channel<Value>) -> Result<Value, ()> {
    let install = async {
        let arch = match (std::env::consts::OS, std::env::consts::ARCH) {
            ("windows", "x86_64") => "win-x64",
            ("windows", "aarch64") => "win-arm64",
            _ => return Err(Error::other("t:extensions.nodeByHand")),
        };
        let offline = || Error::other("t:extensions.offline");
        let sums = crate::extensions::get(format!("{NODE_SITE}/SHASUMS256.txt").parse().map_err(Error::other)?).await?;
        let sums = String::from_utf8_lossy(&sums).into_owned();
        let name = format!("{arch}/node.exe");
        let sum = sums.lines().filter_map(|line| line.split_once("  ")).find(|(_, file)| *file == name).map(|(sum, _)| sum.to_string()).ok_or_else(offline)?;
        let target = own_node();
        let part = target.with_extension("part");
        std::fs::create_dir_all(target.parent().unwrap())?;
        crate::extensions::download(format!("{NODE_SITE}/{name}").parse().map_err(Error::other)?, &part, &on_progress).await?;
        let good = {
            use sha2::{Digest, Sha256};
            let mut hash = Sha256::new();
            std::io::copy(&mut std::fs::File::open(&part)?, &mut hash)?;
            hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect::<String>() == sum
        };
        if !good {
            let _ = std::fs::remove_file(&part);
            return Err(offline());
        }
        std::fs::rename(part, target)
    };
    Ok(answer(install.await))
}

fn answer(result: IoResult<()>) -> Value {
    match result {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    }
}

/// Writes the scripts where Node can run them, only if they are of another version: several extensions start at once.
fn write_scripts() -> IoResult<PathBuf> {
    let dir = crate::config::config_dir().join("host");
    std::fs::create_dir_all(&dir)?;
    for (name, text) in SCRIPTS {
        let file = dir.join(name);
        if std::fs::read_to_string(&file).ok().as_deref() != Some(text) {
            std::fs::write(file, text)?;
        }
    }
    Ok(dir.join("host.cjs"))
}

/// Starts the process of these extensions under the name `key`, to be used with `lsp_send` and `lsp_stop`.
#[tauri::command]
pub async fn host_start(servers: State<'_, crate::lsp::Servers>, key: String, ids: Vec<String>, cwd: Option<PathBuf>, on_message: Channel<String>) -> Result<Value, ()> {
    if let Some(id) = ids.iter().find(|id| !valid_id(id) || !folder().join(id).is_dir()) {
        return Ok(json!({ "success": false, "error": id }));
    }
    let Some(node) = find_node().await else {
        return Ok(json!({ "success": false, "needsNode": true }));
    };
    let script = match write_scripts() {
        Ok(script) => script,
        Err(err) => return Ok(json!({ "success": false, "error": err.to_string() })),
    };
    let mut command = quiet(&node);
    command.arg(script).current_dir(cwd.filter(|dir| dir.is_dir()).unwrap_or_else(crate::config::home_dir));
    Ok(match crate::lsp::run(&servers, key, command, crate::lsp::Framing::Headers, on_message) {
        Ok(()) => json!({ "success": true, "extensions": folder(), "data": data_folder() }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

/// What an extension asks to keep secret, protected like the app's own API keys.
#[tauri::command]
pub fn host_secret(value: String, open: bool) -> Option<String> {
    if open {
        let closed = BASE64_STANDARD.decode(value).ok()?;
        return crate::secrets::decrypt(&closed).and_then(|plain| String::from_utf8(plain).ok());
    }
    crate::secrets::encrypt(value.as_bytes()).map(|closed| BASE64_STANDARD.encode(closed))
}

/// The system's dialogs, with what an extension may ask of them. Answers the chosen paths.
#[tauri::command(async)]
pub fn host_dialog(window: WebviewWindow, kind: String, title: Option<String>, path: Option<PathBuf>, filters: Option<std::collections::HashMap<String, Vec<String>>>) -> Vec<PathBuf> {
    let mut dialog = window.dialog().file().set_parent(&window);
    if let Some(title) = title {
        dialog = dialog.set_title(title);
    }
    if let Some(path) = path {
        if kind == "save" {
            if let Some(name) = path.file_name() {
                dialog = dialog.set_file_name(name.to_string_lossy());
            }
        }
        if let Some(dir) = path.ancestors().find(|p| p.is_dir()) {
            dialog = dialog.set_directory(dir);
        }
    }
    for (name, endings) in filters.unwrap_or_default() {
        dialog = dialog.add_filter(name, &endings.iter().map(String::as_str).collect::<Vec<_>>());
    }
    let chosen = match kind.as_str() {
        "save" => dialog.blocking_save_file().into_iter().collect(),
        "folder" => dialog.blocking_pick_folder().into_iter().collect(),
        "folders" => dialog.blocking_pick_folders().unwrap_or_default(),
        "files" => dialog.blocking_pick_files().unwrap_or_default(),
        _ => dialog.blocking_pick_file().into_iter().collect::<Vec<_>>(),
    };
    chosen.into_iter().filter_map(|p| p.into_path().ok()).collect()
}
