//! Language servers: the programs that know a language and tell the editor about errors, definitions
//! and completions. This module only starts them and carries messages; `src/lsp/` speaks with them.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use tauri::{ipc::Channel, State};
use tokio::io::{AsyncBufReadExt, AsyncRead, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;
use tokio::sync::mpsc::{unbounded_channel, UnboundedSender};

/// A server sending something bigger than this isn't speaking the protocol.
const MAX_MESSAGE: usize = 256 * 1024 * 1024;

/// Where to write for each running server. Dropping the sender ends the server.
#[derive(Default)]
pub struct Servers(Mutex<HashMap<String, UnboundedSender<String>>>);

/// Where installers put these programs, even when that folder isn't in PATH yet.
fn search_dirs() -> Vec<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    let home = crate::config::home_dir();
    dirs.extend([home.join("go/bin"), home.join(".cargo/bin"), home.join(".dotnet/tools")]);
    if let Some(dir) = std::env::var_os("APPDATA") {
        dirs.push(Path::new(&dir).join("npm"));
    }
    if let Some(dir) = std::env::var_os("LOCALAPPDATA") {
        dirs.push(Path::new(&dir).join("Microsoft/WinGet/Links"));
    }
    dirs
}

/// The program's full path. Only looks in those folders: never in the open one, where a project
/// could have left something with the same name.
pub fn find_program(name: &str) -> Option<PathBuf> {
    if name.is_empty() || name.contains(['/', '\\', ':']) {
        return None;
    }
    let endings: &[&str] = if cfg!(windows) { &[".exe", ".cmd", ".bat"] } else { &[""] };
    search_dirs()
        .iter()
        .filter(|dir| dir.is_absolute())
        .flat_map(|dir| endings.iter().map(move |ending| dir.join(format!("{name}{ending}"))))
        .find(|path| path.is_file())
}

#[tauri::command]
pub fn lsp_installed(program: String) -> bool {
    find_program(&program).is_some()
}

/// Reads one message: headers, an empty line and as many bytes as Content-Length says.
async fn read_message(from: &mut (impl AsyncRead + AsyncBufReadExt + Unpin)) -> Option<String> {
    let mut length = None;
    loop {
        let mut line = String::new();
        if from.read_line(&mut line).await.ok()? == 0 {
            return None;
        }
        let line = line.trim();
        if line.is_empty() {
            if length.is_some() {
                break;
            }
            continue;
        }
        if let Some((name, value)) = line.split_once(':') {
            if name.eq_ignore_ascii_case("content-length") {
                length = value.trim().parse::<usize>().ok().filter(|n| *n <= MAX_MESSAGE);
            }
        }
    }
    let mut body = vec![0; length?];
    from.read_exact(&mut body).await.ok()?;
    Some(String::from_utf8_lossy(&body).into_owned())
}

/// Starts a server. Its messages arrive through `on_message`; an empty one means that it ended.
#[tauri::command]
pub async fn lsp_start(servers: State<'_, Servers>, id: String, program: String, args: Vec<String>, cwd: PathBuf, on_message: Channel<String>) -> Result<Value, ()> {
    let Some(path) = find_program(&program) else {
        return Ok(json!({ "success": false, "error": program }));
    };
    let mut command = Command::new(path);
    command.args(args).current_dir(cwd).kill_on_drop(true);
    #[cfg(windows)]
    command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    // The server watches this process, and leaves when it's gone.
    Ok(match run(&servers, id, command, on_message) {
        Ok(()) => json!({ "success": true, "processId": std::process::id() }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

/// Runs a program that speaks in these messages, until it ends or its entry is removed.
pub fn run(servers: &Servers, id: String, mut command: Command, on_message: Channel<String>) -> std::io::Result<()> {
    let mut child = command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn()?;
    let mut stdin = child.stdin.take().unwrap();
    let mut stdout = BufReader::new(child.stdout.take().unwrap());
    let (sender, mut outgoing) = unbounded_channel::<String>();
    servers.0.lock().unwrap().insert(id, sender);

    tokio::spawn(async move {
        let reading = async {
            while let Some(message) = read_message(&mut stdout).await {
                if on_message.send(message).is_err() {
                    break;
                }
            }
        };
        let writing = async {
            while let Some(message) = outgoing.recv().await {
                let framed = format!("Content-Length: {}\r\n\r\n{message}", message.len());
                if stdin.write_all(framed.as_bytes()).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        };
        tokio::select! { _ = reading => {}, _ = writing => {} }
        crate::shell::kill_tree(&mut child).await;
        let _ = on_message.send(String::new());
    });
    Ok(())
}

#[tauri::command]
pub fn lsp_send(servers: State<Servers>, id: String, message: String) {
    if let Some(server) = servers.0.lock().unwrap().get(&id) {
        let _ = server.send(message);
    }
}

#[tauri::command]
pub fn lsp_stop(servers: State<Servers>, id: String) {
    servers.0.lock().unwrap().remove(&id);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn messages_are_framed_by_bytes() {
        let text = "Content-Length: 4\r\nContent-Type: x\r\n\r\n\"ñ\"Content-Length: 2\r\n\r\n{}";
        let mut from = BufReader::new(text.as_bytes());
        assert_eq!(read_message(&mut from).await.as_deref(), Some("\"ñ\""));
        assert_eq!(read_message(&mut from).await.as_deref(), Some("{}"));
        assert_eq!(read_message(&mut from).await, None);
    }

    #[test]
    fn programs_are_found_by_name_only() {
        assert!(find_program("..\\cmd").is_none() && find_program("C:\\Windows\\System32\\cmd").is_none());
        assert!(!cfg!(windows) || find_program("cmd").is_some());
    }
}
