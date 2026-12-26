//! Commands the agent runs: their output goes back to the model instead of to the terminal panel.

use serde_json::{json, Value};
use std::collections::HashMap;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{ipc::Channel, State};
use tokio::io::{AsyncRead, AsyncReadExt};
use tokio::process::{Child, Command};
use tokio::sync::Notify;

const TIMEOUT: Duration = Duration::from_secs(300);
/// What the interface shows while a command runs, and how often.
const LIVE_BYTES: usize = 4_000;
const LIVE_EVERY: Duration = Duration::from_millis(300);
/// The end of the output is what says how it went; the beginning, what was run.
const KEEP_START: usize = 4_000;
const KEEP_END: usize = 16_000;

/// Commands in progress, by the id the interface gave them.
#[derive(Default)]
pub struct Runs(Mutex<HashMap<String, Arc<Notify>>>);

fn shell(command: &str) -> Command {
    #[cfg(windows)]
    {
        let mut cmd = Command::new("cmd");
        // Raw: cmd doesn't follow the usual quoting rules. The code page makes the output UTF-8.
        cmd.raw_arg(format!("/D /S /C \"chcp 65001>nul & {command}\""));
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
        cmd
    }
    #[cfg(not(windows))]
    {
        let mut cmd = Command::new("sh");
        cmd.arg("-c").arg(command);
        own_group(&mut cmd);
        cmd
    }
}

/// Outside Windows, `kill_tree` ends a whole process group: the command has to lead one.
pub fn own_group(_command: &mut Command) {
    #[cfg(unix)]
    _command.process_group(0);
}

/// Ends the command and everything it started.
pub async fn kill_tree(child: &mut Child) {
    #[cfg(windows)]
    if let Some(pid) = child.id() {
        let mut kill = Command::new("taskkill");
        kill.args(["/T", "/F", "/PID", &pid.to_string()]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
        kill.creation_flags(0x0800_0000);
        let _ = kill.status().await;
    }
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        let _ = Command::new("kill").args(["-KILL", "--", &format!("-{pid}")]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().await;
    }
    let _ = child.kill().await;
}

async fn collect(mut from: impl AsyncRead + Unpin, into: Arc<Mutex<Vec<u8>>>) {
    let mut buffer = [0; 8192];
    while let Ok(n) = from.read(&mut buffer).await {
        if n == 0 {
            break;
        }
        let mut output = into.lock().unwrap();
        output.extend_from_slice(&buffer[..n]);
        // A command that prints without end must not fill the memory.
        if output.len() > 4 * (KEEP_START + KEEP_END) {
            let cut = output.len() - KEEP_END;
            output.drain(KEEP_START..cut);
        }
    }
}

/// Without colour codes, and shortened in the middle when it's long.
fn readable(output: &[u8]) -> String {
    let text = String::from_utf8_lossy(output).replace("\r\n", "\n");
    let ansi = regex::Regex::new(r"\x1b(\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(\x07|\x1b\\))").unwrap();
    let text = ansi.replace_all(&text, "");
    let text = text.trim();
    let count = text.chars().count();
    if count <= KEEP_START + KEEP_END {
        return text.to_string();
    }
    let start: String = text.chars().take(KEEP_START).collect();
    let end: String = text.chars().skip(count - KEEP_END).collect();
    format!("{start}\n[…]\n{end}")
}

#[tauri::command]
pub async fn agent_run(runs: State<'_, Runs>, command: String, cwd: PathBuf, request_id: String, on_output: Channel<String>) -> Result<Value, ()> {
    let mut cmd = shell(&command);
    cmd.current_dir(&cwd).env("NO_COLOR", "1").env("CI", "1").env("GIT_TERMINAL_PROMPT", "0");
    cmd.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = match cmd.spawn() {
        Ok(child) => child,
        Err(err) => return Ok(json!({ "output": err.to_string(), "exitCode": -1, "ended": "error" })),
    };
    let output = Arc::new(Mutex::new(Vec::new()));
    let readers = tokio::spawn({
        let (out, err) = (child.stdout.take().unwrap(), child.stderr.take().unwrap());
        let (a, b) = (output.clone(), output.clone());
        async move { tokio::join!(collect(out, a), collect(err, b)) }
    });
    let stop = Arc::new(Notify::new());
    runs.0.lock().unwrap().insert(request_id.clone(), stop.clone());

    let live = async {
        let mut shown = 0;
        loop {
            tokio::time::sleep(LIVE_EVERY).await;
            let text = {
                let output = output.lock().unwrap();
                if output.len() == shown {
                    continue;
                }
                shown = output.len();
                readable(&output[output.len().saturating_sub(LIVE_BYTES)..])
            };
            let _ = on_output.send(text);
        }
    };
    let (code, ended) = tokio::select! {
        _ = live => unreachable!("it never ends by itself"),
        status = child.wait() => (status.ok().and_then(|s| s.code()).unwrap_or(-1), "exit"),
        _ = stop.notified() => (-1, "stopped"),
        _ = tokio::time::sleep(TIMEOUT) => (-1, "timeout"),
    };
    runs.0.lock().unwrap().remove(&request_id);
    if ended != "exit" {
        kill_tree(&mut child).await;
    }
    // Something it left running in the background may keep the output open: don't wait for that.
    let _ = tokio::time::timeout(Duration::from_secs(1), readers).await;
    let text = readable(&output.lock().unwrap());
    Ok(json!({ "output": text, "exitCode": code, "ended": ended }))
}

#[tauri::command]
pub fn agent_run_stop(runs: State<Runs>, request_id: String) -> Value {
    if let Some(run) = runs.0.lock().unwrap().remove(&request_id) {
        run.notify_one();
    }
    json!({ "success": true })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_is_cleaned_and_shortened() {
        assert_eq!(readable(b"\x1b[31mroj\xc3\xb3\x1b[0m\r\nfin\r\n"), "rojó\nfin");
        let long = readable("x".repeat(50_000).as_bytes());
        assert!(long.contains("[…]") && long.chars().count() < 21_000);
    }
}
