//! Declares the app's commands, which puts them under Tauri's permission system: only the app's own
//! page (see capabilities/default.json) may call them, never a page shown inside a preview frame.

fn main() {
    println!("cargo:rerun-if-changed=src/commands.rs");
    let source = std::fs::read_to_string("src/commands.rs").expect("src/commands.rs");
    let names: Vec<&'static str> = source
        .lines()
        .filter_map(|line| line.trim().strip_prefix("crate::")?.strip_suffix(','))
        .filter_map(|path| path.rsplit("::").next())
        .map(|name| &*name.to_string().leak())
        .collect();
    assert!(!names.is_empty(), "no commands found in src/commands.rs");

    let manifest = tauri_build::AppManifest::new().commands(names.leak());
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build");
}
