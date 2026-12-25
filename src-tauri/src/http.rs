//! A tiny local web server, shared by the Live Server and the agent's before/after preview.
//! It only answers programs on this computer, and only GET and HEAD.

use base64::{engine::general_purpose::STANDARD, Engine};
use sha1::{Digest, Sha1};
use std::io::{Error, ErrorKind, Result as IoResult};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::broadcast;
use tokio::task::{JoinHandle, JoinSet};

const MAX_PORT_ATTEMPTS: u16 = 20;
const MAX_HEAD_BYTES: usize = 32 * 1024;
pub const RELOAD_PATH: &str = "/__cg_live_reload";

pub struct Response {
    pub status: &'static str,
    pub content_type: &'static str,
    pub location: Option<String>,
    pub body: Vec<u8>,
}

impl Response {
    pub fn text(status: &'static str, text: &str) -> Self {
        Self { status, content_type: "text/plain; charset=utf-8", location: None, body: text.into() }
    }
    pub fn not_found() -> Self {
        Self::text("404 Not Found", "Not found")
    }
    pub fn ok(content_type: &'static str, body: Vec<u8>) -> Self {
        Self { status: "200 OK", content_type, location: None, body }
    }
    pub fn redirect(location: String) -> Self {
        Self { location: Some(location), ..Self::text("302 Found", "") }
    }
}

type Handler = dyn Fn(&str) -> Response + Send + Sync;

/// A running server. Dropping it closes the port and every open connection.
pub struct Server {
    pub port: u16,
    task: JoinHandle<()>,
}

impl Drop for Server {
    fn drop(&mut self) {
        self.task.abort();
    }
}

async fn bind(start: u16) -> IoResult<TcpListener> {
    for port in start..start + MAX_PORT_ATTEMPTS {
        match TcpListener::bind(("127.0.0.1", port)).await {
            // Windows answers "denied" for ports another program holds exclusively or the system reserves.
            Err(err) if matches!(err.kind(), ErrorKind::AddrInUse | ErrorKind::PermissionDenied) => continue,
            other => return other,
        }
    }
    TcpListener::bind(("127.0.0.1", start + MAX_PORT_ATTEMPTS)).await
}

/// `handler` receives the decoded path. `reload`: pages connected to RELOAD_PATH are told to reload whenever it fires.
pub async fn serve(start_port: u16, handler: Arc<Handler>, reload: Option<broadcast::Sender<()>>) -> IoResult<Server> {
    let listener = bind(start_port).await?;
    let port = listener.local_addr()?.port();
    let task = tokio::spawn(async move {
        // Owned by this task, so stopping the server also ends its connections.
        let mut connections = JoinSet::new();
        loop {
            tokio::select! {
                accepted = listener.accept() => {
                    if let Ok((stream, _)) = accepted {
                        let updates = reload.as_ref().map(|r| r.subscribe());
                        connections.spawn(connection(stream, handler.clone(), updates));
                    }
                }
                Some(_) = connections.join_next() => {}
            }
        }
    });
    Ok(Server { port, task })
}

async fn read_head(stream: &mut TcpStream) -> IoResult<String> {
    let mut head = Vec::new();
    let mut chunk = [0u8; 4096];
    while !head.windows(4).any(|w| w == b"\r\n\r\n") {
        let n = stream.read(&mut chunk).await?;
        if n == 0 || head.len() > MAX_HEAD_BYTES {
            return Err(Error::from(ErrorKind::InvalidData));
        }
        head.extend_from_slice(&chunk[..n]);
    }
    Ok(String::from_utf8_lossy(&head).into_owned())
}

async fn connection(mut stream: TcpStream, handler: Arc<Handler>, updates: Option<broadcast::Receiver<()>>) -> IoResult<()> {
    // Browsers open spare connections that never send anything.
    let head = tokio::time::timeout(Duration::from_secs(30), read_head(&mut stream)).await??;
    let mut request = head.lines().next().unwrap_or_default().split(' ');
    let (method, target) = (request.next().unwrap_or_default(), request.next().unwrap_or("/"));
    let path = percent_decode(target.split(['?', '#']).next().unwrap_or("/"));

    if let (Some(updates), Some(RELOAD_PATH)) = (updates, path.as_deref()) {
        return reload_socket(stream, &head, updates).await;
    }
    let response = match (method, path) {
        ("GET" | "HEAD", Some(path)) => tokio::task::spawn_blocking(move || handler(&path)).await.unwrap_or_else(|_| Response::text("500 Internal Server Error", "Server error")),
        ("GET" | "HEAD", None) => Response::not_found(),
        _ => Response::text("405 Method Not Allowed", "Method not allowed"),
    };
    // Never cached: these pages change while you look at them.
    let mut out = format!(
        "HTTP/1.1 {}\r\ncontent-type: {}\r\ncontent-length: {}\r\ncache-control: no-store\r\nconnection: close\r\n",
        response.status, response.content_type, response.body.len()
    );
    if let Some(location) = response.location {
        out += &format!("location: {location}\r\n");
    }
    out += "\r\n";
    stream.write_all(out.as_bytes()).await?;
    if method != "HEAD" {
        stream.write_all(&response.body).await?;
    }
    stream.shutdown().await
}

/// The one WebSocket this server speaks: it only ever sends the text "reload".
async fn reload_socket(mut stream: TcpStream, head: &str, mut updates: broadcast::Receiver<()>) -> IoResult<()> {
    let key = head.lines().find_map(|line| {
        let (name, value) = line.split_once(':')?;
        name.eq_ignore_ascii_case("sec-websocket-key").then(|| value.trim())
    });
    let Some(key) = key else {
        return stream.write_all(b"HTTP/1.1 400 Bad Request\r\ncontent-length: 0\r\nconnection: close\r\n\r\n").await;
    };
    let accept = STANDARD.encode(Sha1::digest(format!("{key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11")));
    stream
        .write_all(format!("HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: {accept}\r\n\r\n").as_bytes())
        .await?;

    let mut incoming = [0u8; 256];
    loop {
        tokio::select! {
            update = updates.recv() => {
                if matches!(update, Err(broadcast::error::RecvError::Closed)) { return Ok(()) }
                stream.write_all(b"\x81\x06reload").await?;
            }
            // The page has nothing to say; this only notices when it leaves (closing frame, or the connection ending).
            read = stream.read(&mut incoming) => {
                if matches!(read, Ok(0) | Err(_)) || incoming[0] & 0x0f == 8 { return Ok(()) }
            }
        }
    }
}

/// `None` when the escapes are malformed or don't form valid text.
fn percent_decode(text: &str) -> Option<String> {
    let mut out = Vec::with_capacity(text.len());
    let mut bytes = text.bytes();
    while let Some(b) = bytes.next() {
        if b != b'%' {
            out.push(b);
            continue;
        }
        let mut digit = || (bytes.next()? as char).to_digit(16);
        out.push((digit()? * 16 + digit()?) as u8);
    }
    String::from_utf8(out).ok()
}

/// Escapes a path for use in a URL, leaving its slashes alone.
pub fn percent_encode(path: &str) -> String {
    path.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' | b'/' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Maps a request path to a file under `root`, refusing anything that would escape it.
pub fn resolve_under_root(root: &Path, path: &str) -> Option<PathBuf> {
    let mut parts: Vec<&str> = Vec::new();
    for part in path.split(['/', '\\']) {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop()?;
            }
            // A colon would name another drive, or a hidden stream of a file.
            _ if part.contains('\0') || (cfg!(windows) && part.contains(':')) => return None,
            _ => parts.push(part),
        }
    }
    Some(parts.iter().fold(root.to_path_buf(), |dir, part| dir.join(part)))
}

pub fn is_html(path: &Path) -> bool {
    mime(path).starts_with("text/html")
}

pub fn mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or_default().to_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "json" => "application/json",
        "svg" => "image/svg+xml",
        "wasm" => "application/wasm",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        "woff" => "font/woff",
        "woff2" => "font/woff2",
        "ttf" => "font/ttf",
        "otf" => "font/otf",
        "mp4" => "video/mp4",
        "webm" => "video/webm",
        "mp3" => "audio/mpeg",
        "wav" => "audio/wav",
        "txt" => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_stay_under_the_root() {
        let root = Path::new("site");
        assert_eq!(resolve_under_root(root, "/a/../b.html"), Some(root.join("b.html")));
        for bad in ["/../x", "/a/../../x", "\\..\\x", "/a\0"] {
            assert_eq!(resolve_under_root(root, bad), None, "{bad}");
        }
        #[cfg(windows)]
        assert_eq!(resolve_under_root(root, "/C:/Windows/win.ini"), None);
    }

    #[test]
    fn escapes() {
        assert_eq!(percent_decode("/a%20%C3%B1").as_deref(), Some("/a ñ"));
        assert_eq!(percent_decode("/%zz"), None);
        assert_eq!(percent_decode("/%ff"), None);
        assert_eq!(percent_encode("a b/ñ.html"), "a%20b/%C3%B1.html");
    }
}
