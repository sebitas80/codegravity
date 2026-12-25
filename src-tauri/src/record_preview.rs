//! Serves a "before" and an "after" snapshot of the workspace for the Agent Record's live preview.
//!
//! Files touched by the change come from memory; anything else is read off the disk, where an
//! untouched file is the same on either side. Because these are real pages with real addresses,
//! links between them work and the whole project can be browsed, not just the changed file.

use crate::http::{self, Response, Server};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::State;

const START_PORT: u16 = 5800;

type Files = HashMap<String, String>;

#[derive(Default)]
pub struct RecordPreview(Mutex<Option<Server>>);

fn normalize(path: &str) -> String {
    let path = path.replace('\\', "/");
    path.strip_prefix("./").unwrap_or(&path).trim_start_matches('/').to_string()
}

fn normalize_keys(files: Files) -> Files {
    files.into_iter().map(|(path, content)| (normalize(&path), content)).collect()
}

fn respond(root: &Path, before: &Files, after: &Files, path: &str) -> Response {
    let (files, rest) = if let Some(rest) = path.strip_prefix("/before/") {
        (before, rest)
    } else if let Some(rest) = path.strip_prefix("/after/") {
        (after, rest)
    } else {
        return Response::not_found();
    };
    let mut relative = normalize(rest);
    if relative.is_empty() {
        relative = "index.html".into();
    }
    if let Some(content) = files.get(&relative) {
        return Response::ok(http::mime(Path::new(&relative)), content.clone().into());
    }
    match http::resolve_under_root(root, &relative) {
        None => Response::text("403 Forbidden", "Forbidden"),
        Some(file) => std::fs::read(&file).map(|body| Response::ok(http::mime(&file), body)).unwrap_or_else(|_| Response::not_found()),
    }
}

#[tauri::command]
pub async fn record_preview_start(state: State<'_, RecordPreview>, root: PathBuf, before: Files, after: Files) -> Result<Value, ()> {
    *state.0.lock().unwrap() = None;
    let (before, after) = (normalize_keys(before), normalize_keys(after));
    Ok(match http::serve(START_PORT, Arc::new(move |path: &str| respond(&root, &before, &after, path)), None).await {
        Ok(server) => {
            let port = server.port;
            *state.0.lock().unwrap() = Some(server);
            json!({ "success": true, "port": port })
        }
        Err(err) => json!({ "success": false, "port": 0, "error": err.to_string() }),
    })
}

#[tauri::command]
pub fn record_preview_stop(state: State<RecordPreview>) -> Value {
    *state.0.lock().unwrap() = None;
    json!({ "success": true })
}
