//! Real terminal sessions (ConPTY on Windows).

use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{mpsc, Mutex};
use std::thread;
use tauri::{ipc::Channel, AppHandle, Manager, State};

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
}

#[derive(Default)]
pub struct Terminals {
    sessions: Mutex<HashMap<String, Session>>,
    next_id: AtomicU64,
}

impl Terminals {
    /// Taken out before being closed: closing waits for the shell, and must not hold up the other sessions.
    fn take(&self, id: &str) -> Option<Session> {
        self.sessions.lock().unwrap().remove(id)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum TerminalEvent {
    Data { data: String },
    #[serde(rename_all = "camelCase")]
    Exit { exit_code: u32 },
}

#[derive(Serialize)]
pub struct Created {
    id: String,
    pid: Option<u32>,
}

fn shell() -> String {
    if cfg!(windows) {
        std::env::var("COMSPEC").unwrap_or_else(|_| "cmd.exe".into())
    } else {
        std::env::var("SHELL").unwrap_or_else(|_| "/bin/bash".into())
    }
}

#[tauri::command(async)]
#[allow(clippy::too_many_arguments)]
pub fn terminal_create(
    app: AppHandle,
    cwd: Option<PathBuf>,
    cols: Option<u16>,
    rows: Option<u16>,
    program: Option<String>,
    args: Option<Vec<String>>,
    env: Option<HashMap<String, String>>,
    on_event: Channel<TerminalEvent>,
) -> Result<Created, String> {
    let size = PtySize { cols: cols.unwrap_or(80).max(1), rows: rows.unwrap_or(24).max(1), pixel_width: 0, pixel_height: 0 };
    let pair = native_pty_system().openpty(size).map_err(|e| e.to_string())?;

    // Terminals on macOS start login shells: that is where people's settings are read.
    let login = cfg!(target_os = "macos") && program.is_none();
    let mut command = CommandBuilder::new(program.unwrap_or_else(shell));
    command.args(args.unwrap_or_else(|| if login { vec!["-l".into()] } else { vec![] }));
    // Apps opened from Finder have no language set, and accents would break.
    if cfg!(target_os = "macos") && std::env::var_os("LANG").is_none() {
        command.env("LANG", "en_US.UTF-8");
    }
    for (name, value) in env.unwrap_or_default() {
        command.env(name, value);
    }
    command.cwd(cwd.filter(|dir| Path::new(dir).is_dir()).unwrap_or_else(crate::config::home_dir));
    if !cfg!(windows) {
        command.env("TERM", "xterm-256color");
    }
    let mut child = pair.slave.spawn_command(command).map_err(|e| e.to_string())?;
    let pid = child.process_id();
    drop(pair.slave);

    let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
    let writer = pair.master.take_writer().map_err(|e| e.to_string())?;
    let terminals = app.state::<Terminals>();
    let id = format!("term-{}", terminals.next_id.fetch_add(1, Ordering::Relaxed));
    terminals.sessions.lock().unwrap().insert(id.clone(), Session { master: pair.master, writer, killer: child.clone_killer() });

    let (tx, rx) = mpsc::channel::<Vec<u8>>();
    thread::spawn(move || {
        let mut buffer = [0u8; 16 * 1024];
        while let Ok(n) = reader.read(&mut buffer) {
            if n == 0 || tx.send(buffer[..n].to_vec()).is_err() {
                break;
            }
        }
    });

    let output = on_event.clone();
    let sender = thread::spawn(move || {
        // Keeps the bytes of a character that was cut between two reads.
        let mut decoder = encoding_rs::UTF_8.new_decoder_without_bom_handling();
        while let Ok(mut bytes) = rx.recv() {
            // A program printing fast is sent in few big messages instead of thousands of small ones.
            while bytes.len() < 256 * 1024 {
                let Ok(more) = rx.try_recv() else { break };
                bytes.extend(more);
            }
            let mut data = String::with_capacity(decoder.max_utf8_buffer_length(bytes.len()).unwrap_or(bytes.len() * 3));
            let _ = decoder.decode_to_string(&bytes, &mut data, false);
            if !data.is_empty() && output.send(TerminalEvent::Data { data }).is_err() {
                break;
            }
        }
    });

    let session_id = id.clone();
    thread::spawn(move || {
        let exit_code = child.wait().map(|status| status.exit_code()).unwrap_or(1);
        // Closing the pseudo console is what ends the reader; the last output still goes out before the exit notice.
        drop(app.state::<Terminals>().take(&session_id));
        let _ = sender.join();
        let _ = on_event.send(TerminalEvent::Exit { exit_code });
    });
    Ok(Created { id, pid })
}

#[tauri::command(async)]
pub fn terminal_write(state: State<Terminals>, id: String, data: String) {
    if let Some(session) = state.sessions.lock().unwrap().get_mut(&id) {
        let _ = session.writer.write_all(data.as_bytes()).and_then(|()| session.writer.flush());
    }
}

#[tauri::command(async)]
pub fn terminal_resize(state: State<Terminals>, id: String, cols: u16, rows: u16) {
    if let Some(session) = state.sessions.lock().unwrap().get(&id) {
        let _ = session.master.resize(PtySize { cols: cols.max(1), rows: rows.max(1), pixel_width: 0, pixel_height: 0 });
    }
}

#[tauri::command(async)]
pub fn terminal_dispose(state: State<Terminals>, id: String) {
    if let Some(mut session) = state.take(&id) {
        let _ = session.killer.kill();
    }
}

pub fn kill_all(app: &AppHandle) {
    let sessions = std::mem::take(&mut *app.state::<Terminals>().sessions.lock().unwrap());
    for mut session in sessions.into_values() {
        let _ = session.killer.kill();
    }
}
