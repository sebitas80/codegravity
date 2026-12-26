//! The app window: creation, controls, and what may happen inside its web view.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::{webview::NewWindowResponse, AppHandle, Emitter, Manager, State, Theme, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, Window};

/// Whether the interface reported unsaved files: closing the window then asks first.
#[derive(Default)]
pub struct Unsaved(AtomicBool);

fn is_app_page(url: &Url) -> bool {
    url.scheme() == "tauri"
        || url.host_str() == Some("tauri.localhost")
        || (cfg!(debug_assertions) && url.host_str() == Some("localhost") && url.port() == Some(5173))
}

fn open_outside(url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto") {
        let _ = open::that_detached(url.as_str());
    }
}

/// Above this many pixels (2560 x 1600) the graphics card draws the window.
const MAX_SOFTWARE_PIXELS: u64 = 2560 * 1600;

/// Browser options. A graphics driver reserves 150 to 200 MB for each program that uses it, more
/// than all the rest of the app. Drawing on the processor stays at 60 frames per second on common
/// screens, so the card is only used on very large ones, or when CODEGRAVITY_GPU=1 asks for it.
fn browser_args(app: &AppHandle) -> String {
    // The first part is what Tauri sets by default; giving options of our own replaces it.
    let mut args = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection".to_string();
    let largest = app.available_monitors().unwrap_or_default().iter().map(|m| u64::from(m.size().width) * u64::from(m.size().height)).max();
    let wants_gpu = std::env::var("CODEGRAVITY_GPU").is_ok_and(|v| v == "1");
    if !wants_gpu && largest.is_some_and(|pixels| pixels <= MAX_SOFTWARE_PIXELS) {
        args += " --disable-gpu";
    }
    args
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default());
    // The interface draws the title bar. On macOS the system's own buttons stay, over it.
    #[cfg(target_os = "macos")]
    let builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true);
    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);
    let window = builder
        .title("CodeGravity")
        .inner_size(1400.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .center()
        .theme(Some(Theme::Dark))
        .background_color(tauri::window::Color(0x1e, 0x1e, 0x1e, 0xff))
        .visible(false)
        .additional_browser_args(&browser_args(app))
        // The explorer uses the web view's own drag and drop.
        .disable_drag_drop_handler()
        .enable_clipboard_access()
        // The window only ever shows the app itself. A link clicked inside a document preview, or a
        // file dropped on the window, must not replace it: that would lose every unsaved change.
        .on_navigation(|url| {
            if is_app_page(url) || matches!(url.scheme(), "about" | "blob" | "data") {
                return true;
            }
            open_outside(url);
            false
        })
        .on_new_window(|url, _| {
            open_outside(&url);
            NewWindowResponse::Deny
        })
        .build()?;

    #[cfg(windows)]
    tune_webview(&window);

    // `window_ready` shows the window once there is something to see. Should the page fail to
    // load, an empty window is still better than an invisible process.
    let fallback = window.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(5)).await;
        let _ = fallback.show();
    });
    Ok(())
}

/// Turns off the browser behaviour an app must not have: Ctrl+R and F5 reloading the page
/// (discarding unsaved files), the browser's context menu, and its status bar.
#[cfg(windows)]
fn tune_webview(window: &WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2Settings3;
    use webview2_com::ProcessFailedEventHandler;
    use windows::core::Interface;

    let app = window.app_handle().clone();
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        if let Ok(settings) = core.Settings() {
            let _ = settings.SetAreDefaultContextMenusEnabled(false);
            let _ = settings.SetIsStatusBarEnabled(false);
            if let Ok(settings) = settings.cast::<ICoreWebView2Settings3>() {
                let _ = settings.SetAreBrowserAcceleratorKeysEnabled(false);
            }
        }
        // With the page gone nobody could answer the "unsaved files" question, so never block the close.
        let mut token = Default::default();
        let handler = ProcessFailedEventHandler::create(Box::new(move |_, _| {
            app.state::<Unsaved>().0.store(false, Ordering::Relaxed);
            Ok(())
        }));
        let _ = core.add_ProcessFailed(&handler, &mut token);
    });
}

/// True when the close has to wait for the user's answer about unsaved files.
pub fn ask_before_closing(window: &Window) -> bool {
    let unsaved = window.state::<Unsaved>().0.load(Ordering::Relaxed);
    if unsaved {
        let _ = window.emit("window:closeRequested", ());
    }
    unsaved
}

/// A minimised window hands the memory it isn't using back to the system.
#[cfg(windows)]
pub fn adjust_memory_use(window: &Window) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
    };
    use windows::core::Interface;

    static LOW: AtomicBool = AtomicBool::new(false);
    let low = window.is_minimized().unwrap_or(false);
    if LOW.swap(low, Ordering::Relaxed) == low {
        return;
    }
    let Some(webview) = window.get_webview_window(window.label()) else { return };
    let _ = webview.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        if let Ok(core) = core.cast::<ICoreWebView2_19>() {
            let level = if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL };
            let _ = core.SetMemoryUsageTargetLevel(level);
        }
    });
}

#[cfg(not(windows))]
pub fn adjust_memory_use(_window: &Window) {}

/// The interface has painted its first screen.
#[tauri::command]
pub fn window_ready(window: WebviewWindow) {
    let _ = window.show();
    let _ = window.set_focus();
}

#[tauri::command]
pub fn window_minimize(window: WebviewWindow) {
    let _ = window.minimize();
}

#[tauri::command]
pub fn window_maximize(window: WebviewWindow) {
    let _ = if window.is_maximized().unwrap_or(false) { window.unmaximize() } else { window.maximize() };
}

#[tauri::command]
pub fn window_is_maximized(window: WebviewWindow) -> bool {
    window.is_maximized().unwrap_or(false)
}

/// Moves the window with the mouse. On Windows the title bar does it by itself.
#[tauri::command]
pub fn window_drag(window: WebviewWindow) {
    let _ = window.start_dragging();
}

#[tauri::command]
pub fn window_close(window: WebviewWindow) {
    let _ = window.close();
}

#[tauri::command]
pub fn window_set_unsaved(state: State<Unsaved>, unsaved: bool) {
    state.0.store(unsaved, Ordering::Relaxed);
}
