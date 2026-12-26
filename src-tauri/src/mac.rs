//! What only macOS needs: the menu at the top of the screen, and the PATH of the user's shell.

use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::Duration;
use tauri::menu::{Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager};

const QUIT: &str = "quit";

/// Without an Edit menu, macOS gives no app Cmd+C or Cmd+V. The rest is in the app's own menu bar.
/// Cmd+W is left out on purpose: there it closes a tab, not the window.
pub fn menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let edit = Submenu::with_items(app, "Edit", true, &[
        &PredefinedMenuItem::undo(app, None)?,
        &PredefinedMenuItem::redo(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        &PredefinedMenuItem::cut(app, None)?,
        &PredefinedMenuItem::copy(app, None)?,
        &PredefinedMenuItem::paste(app, None)?,
        &PredefinedMenuItem::select_all(app, None)?,
    ])?;
    let own = Submenu::with_items(app, "CodeGravity", true, &[
        &PredefinedMenuItem::hide(app, None)?,
        &PredefinedMenuItem::hide_others(app, None)?,
        &PredefinedMenuItem::show_all(app, None)?,
        &PredefinedMenuItem::separator(app)?,
        // The system's own Quit doesn't ask about unsaved files.
        &MenuItem::with_id(app, QUIT, "Quit CodeGravity", true, Some("Cmd+Q"))?,
    ])?;
    Menu::with_items(app, &[&own, &edit])
}

pub fn on_menu(app: &AppHandle, event: MenuEvent) {
    if event.id() == QUIT {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.close();
        }
    }
}

/// Apps opened from Finder get a bare PATH, without Homebrew, npm or what the user set up: git, node
/// and language servers would seem to be missing. Asks the user's shell for the real one.
/// Must run before any thread starts, because it changes this process's environment.
pub fn adopt_user_path() {
    let current = std::env::var("PATH").unwrap_or_default();
    if current.contains("/usr/local/bin") || current.contains("/opt/homebrew/bin") {
        return; // Started from a terminal.
    }
    const MARK: &str = "__codegravity_path__";
    let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let output = Command::new(shell).args(["-ilc", &format!("printf '%s' \"{MARK}$PATH{MARK}\"")]).stdin(Stdio::null()).stderr(Stdio::null()).output();
        let _ = tx.send(output.ok());
    });
    // A slow or broken shell configuration must not keep the app from opening.
    let printed = rx.recv_timeout(Duration::from_secs(3)).ok().flatten().map(|o| String::from_utf8_lossy(&o.stdout).into_owned());
    let path = printed.as_deref().and_then(|text| text.split(MARK).nth(1)).filter(|path| path.contains('/')).map(str::to_string);
    std::env::set_var("PATH", path.unwrap_or_else(|| format!("/opt/homebrew/bin:/usr/local/bin:{current}")));
}
