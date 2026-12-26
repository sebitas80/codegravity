// No console window behind the app, not even in debug builds: what they print still reaches the terminal that starts them.
#![windows_subsystem = "windows"]

mod ai;
mod catalog;
mod commands;
mod config;
mod extensions;
mod files;
mod git;
mod host;
mod http;
mod index;
mod live_server;
mod lsp;
#[cfg(target_os = "macos")]
mod mac;
mod mcp;
mod record_preview;
mod search;
mod secrets;
mod shell;
mod stream;
mod terminal;
mod update;
mod window;

use tauri::{RunEvent, WindowEvent};

fn main() {
    #[cfg(target_os = "macos")]
    mac::adopt_user_path();

    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(mac::menu).on_menu_event(mac::on_menu);
    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Found::default())
        .manage(shell::Runs::default())
        .manage(lsp::Servers::default())
        .manage(window::Unsaved::default())
        .manage(terminal::Terminals::default())
        .manage(live_server::LiveServer::default())
        .manage(record_preview::RecordPreview::default())
        .manage(ai::Chats::default())
        .invoke_handler(commands::handler())
        .setup(|app| Ok(window::create(app.handle())?))
        .on_window_event(|win, event| match event {
            WindowEvent::CloseRequested { api, .. } if window::ask_before_closing(win) => api.prevent_close(),
            WindowEvent::Resized(_) => window::adjust_memory_use(win),
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("CodeGravity could not start");

    app.run(|handle, event| {
        // Shells and servers are children of this process: none may outlive it.
        if let RunEvent::Exit = event {
            terminal::kill_all(handle);
        }
    });
}
