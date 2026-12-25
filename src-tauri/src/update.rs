//! Updates from GitHub Releases. The updater only accepts files signed with the author's key,
//! whose public half is in tauri.conf.json.

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{ipc::Channel, AppHandle, State};
use tauri_plugin_updater::{Update, UpdaterExt};

/// The new version found by the last check.
#[derive(Default)]
pub struct Found(Mutex<Option<Update>>);

#[derive(Clone, Serialize)]
pub struct Progress {
    downloaded: u64,
    total: Option<u64>,
}

async fn check(app: &AppHandle) -> tauri_plugin_updater::Result<Option<Update>> {
    let handle = app.clone();
    app.updater_builder()
        // Installing ends this process at once: the shells it started must not outlive it.
        .on_before_exit(move || crate::terminal::kill_all(&handle))
        .build()?
        .check()
        .await
}

#[tauri::command]
pub async fn update_check(app: AppHandle, found: State<'_, Found>) -> Result<Value, ()> {
    Ok(match check(&app).await {
        Ok(update) => {
            let answer = json!({ "success": true, "version": update.as_ref().map(|u| &u.version) });
            *found.0.lock().unwrap() = update;
            answer
        }
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}

/// Downloads the version found, checks its signature and runs its installer, which closes the app
/// and opens it again. Only returns if something fails.
#[tauri::command]
pub async fn update_install(found: State<'_, Found>, on_progress: Channel<Progress>) -> Result<Value, ()> {
    let Some(update) = found.0.lock().unwrap().clone() else {
        return Ok(json!({ "success": false, "error": "No update" }));
    };
    let mut downloaded = 0;
    let result = update
        .download_and_install(
            |chunk, total| {
                downloaded += chunk as u64;
                let _ = on_progress.send(Progress { downloaded, total });
            },
            || {},
        )
        .await;
    Ok(match result {
        Ok(()) => json!({ "success": true }),
        Err(err) => json!({ "success": false, "error": err.to_string() }),
    })
}
