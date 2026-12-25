//! Live Server: serves the workspace to the browser and reloads the page when a file changes.

use crate::http::{self, Response, Server};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tauri::State;
use tokio::sync::{broadcast, mpsc, Mutex};

const START_PORT: u16 = 5500;
const RELOAD_DEBOUNCE: Duration = Duration::from_millis(200);
const WATCH_IGNORED: &[&str] = &["node_modules", ".git", "dist", "dist-electron", ".cache", ".vscode", ".idea", "target"];

/// Added to every served page: reloads on a "reload" message, and once more if the server itself restarts (its socket just closed).
const RELOAD_SCRIPT: &str = "
<script>
(function() {
  var ws = new WebSocket('ws://' + location.host + '/__cg_live_reload')
  ws.onmessage = function(e) { if (e.data === 'reload') location.reload() }
  ws.onclose = function() { setTimeout(function() { location.reload() }, 1000) }
})()
</script>
";

struct Running {
    server: Server,
    /// Kept only to stay alive: dropping it stops watching.
    _watcher: Option<RecommendedWatcher>,
}

#[derive(Default)]
pub struct LiveServer(Mutex<Option<Running>>);

fn inject_reload(html: &str) -> String {
    match html.find("</body>") {
        Some(at) => format!("{}{RELOAD_SCRIPT}{}", &html[..at], &html[at..]),
        None => format!("{html}{RELOAD_SCRIPT}"),
    }
}

fn respond(root: &Path, path: &str) -> Response {
    let Some(mut file) = http::resolve_under_root(root, path) else { return Response::not_found() };
    if file.is_dir() {
        // Without the trailing slash the page's relative links would resolve one level too high.
        if !path.ends_with('/') {
            return Response::redirect(http::percent_encode(path) + "/");
        }
        file.push("index.html");
    }
    match std::fs::read(&file) {
        Ok(body) if http::is_html(&file) => Response::ok(http::mime(&file), inject_reload(&String::from_utf8_lossy(&body)).into()),
        Ok(body) => Response::ok(http::mime(&file), body),
        Err(_) => Response::not_found(),
    }
}

/// Fires `reload` shortly after the last of a burst of changes.
fn watch(root: &Path, reload: broadcast::Sender<()>) -> notify::Result<RecommendedWatcher> {
    let (tx, mut rx) = mpsc::unbounded_channel::<()>();
    let base = root.to_path_buf();
    let mut watcher = notify::recommended_watcher(move |event: notify::Result<notify::Event>| {
        let Ok(event) = event else { return };
        let relevant = |path: &PathBuf| {
            let first = path.strip_prefix(&base).ok().and_then(|p| p.components().next());
            first.is_some_and(|c| !WATCH_IGNORED.contains(&c.as_os_str().to_string_lossy().as_ref()))
        };
        if !matches!(event.kind, EventKind::Access(_)) && event.paths.iter().any(relevant) {
            let _ = tx.send(());
        }
    })?;
    watcher.watch(root, RecursiveMode::Recursive)?;
    tokio::spawn(async move {
        while rx.recv().await.is_some() {
            while let Ok(Some(())) = tokio::time::timeout(RELOAD_DEBOUNCE, rx.recv()).await {}
            let _ = reload.send(());
        }
    });
    Ok(watcher)
}

#[tauri::command]
pub async fn live_server_start(state: State<'_, LiveServer>, root: PathBuf, open_path: Option<String>) -> Result<Value, ()> {
    let mut running = state.0.lock().await;
    *running = None;
    let (reload, _) = broadcast::channel(16);
    let served = root.clone();
    let server = match http::serve(START_PORT, Arc::new(move |path: &str| respond(&served, path)), Some(reload.clone())).await {
        Ok(server) => server,
        Err(err) => return Ok(json!({ "success": false, "port": 0, "url": "", "error": err.to_string() })),
    };
    // 127.0.0.1 rather than localhost, which can resolve to ::1 and reach some other program.
    let page = http::percent_encode(open_path.unwrap_or_default().trim_start_matches('/'));
    let url = format!("http://127.0.0.1:{}/{page}", server.port);
    let port = server.port;
    // A folder that can't be watched loses auto-reload, not the server.
    *running = Some(Running { server, _watcher: watch(&root, reload).ok() });
    // Tests set this to keep the real browser out of it.
    if std::env::var_os("CODEGRAVITY_NO_BROWSER").is_none() {
        let _ = open::that_detached(&url);
    }
    Ok(json!({ "success": true, "port": port, "url": url }))
}

#[tauri::command]
pub async fn live_server_stop(state: State<'_, LiveServer>) -> Result<Value, ()> {
    if let Some(running) = state.0.lock().await.take() {
        drop(running.server);
    }
    Ok(json!({ "success": true }))
}
