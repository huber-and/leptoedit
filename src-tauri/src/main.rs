#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(target_os = "macos")]
mod macos_quit;

use std::sync::atomic::{AtomicBool, Ordering};

/// Mirrors whether any tab holds unsaved text. Only the macOS quit handler reads it.
static UNSAVED: AtomicBool = AtomicBool::new(false);

#[tauri::command]
fn set_unsaved(unsaved: bool) {
    UNSAVED.store(unsaved, Ordering::Relaxed);
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![set_unsaved])
        .setup(|_app| {
            #[cfg(target_os = "macos")]
            macos_quit::install(_app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Leptoedit");
}
