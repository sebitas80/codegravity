//! Connections to MCP servers: programs or addresses that offer tools to the agent.
//! This module only starts them and carries messages; `src/ai/mcp.ts` speaks the protocol.

use crate::lsp::{find_program, run, Framing, Servers};
use crate::stream::Events;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{ipc::Channel, State};
use tokio::process::Command;

/// A tool may take its time (a browser opening a page, a long query).
const TIMEOUT: Duration = Duration::from_secs(300);
const MAX_ANSWER: usize = 64 * 1024 * 1024;

/// The person wrote the command themselves: it can be a full path, or a name to look for.
fn program(command: &str) -> Option<PathBuf> {
    let path = Path::new(command);
    if path.is_absolute() { path.is_file().then(|| path.into()) } else { find_program(command.trim_end_matches(".cmd").trim_end_matches(".exe")) }
}

/// Starts a server that speaks through its standard input and output, to be used with `lsp_send` and `lsp_stop`.
#[tauri::command]
pub async fn mcp_start(servers: State<'_, Servers>, id: String, command: String, args: Vec<String>, env: HashMap<String, String>, on_message: Channel<String>) -> Result<Value, ()> {
    let Some(path) = program(command.trim()) else {
        return Ok(json!({ "success": false, "error": format!("t:mcp.notFound:{command}") }));
    };
    let mut process = Command::new(path);
    process.args(args).envs(env).current_dir(crate::config::home_dir()).kill_on_drop(true);
    #[cfg(windows)]
    process.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    Ok(match run(&servers, id, process, Framing::Lines, on_message) {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

/// Sends a message to a server on the network and returns what it answers to it.
#[tauri::command]
pub async fn mcp_http(url: String, headers: HashMap<String, String>, message: Value) -> Value {
    match tokio::time::timeout(TIMEOUT, exchange(&url, headers, &message)).await {
        Ok(Ok(answer)) => answer,
        Ok(Err(err)) => json!({ "error": err.to_string() }),
        Err(_) => json!({ "error": "t:agent.timeout" }),
    }
}

async fn exchange(url: &str, headers: HashMap<String, String>, message: &Value) -> Result<Value, reqwest::Error> {
    let mut request = crate::ai::client().post(url).header("content-type", "application/json").header("accept", "application/json, text/event-stream");
    for (name, value) in headers {
        request = request.header(name, value);
    }
    let mut response = request.body(message.to_string()).send().await?;
    let status = response.status().as_u16();
    let header = |name: &str| response.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or_default().to_string();
    let (session, kind) = (header("mcp-session-id"), header("content-type"));
    let id = &message["id"];
    let mut answer = Value::Null;
    if kind.contains("event-stream") {
        // Other messages may come first. The server can leave the stream open after the one that matters.
        let mut events = Events::default();
        let mut size = 0;
        while let Some(piece) = response.chunk().await? {
            size += piece.len();
            if let Some(found) = events.add(&piece).into_iter().find(|event| event["id"] == *id && event["method"].is_null()) {
                answer = found;
                break;
            }
            if size > MAX_ANSWER {
                break;
            }
        }
    } else {
        let body = response.bytes().await?;
        answer = serde_json::from_slice(&body).unwrap_or_else(|_| json!(String::from_utf8_lossy(&body).chars().take(300).collect::<String>()));
    }
    Ok(json!({ "status": status, "session": session, "answer": answer }))
}
