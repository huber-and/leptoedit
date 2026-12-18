//! The user's own sort formats: YAML files in a folder of the app's config.
//!
//! The page may read and write the files there, so formats can be made from a template and changed in a tab.

use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde::Serialize;
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

const FOLDER: &str = "sort-orders";

type Result<T> = std::result::Result<T, String>;

#[derive(Serialize)]
pub struct FormatFile {
    name: String,
    path: PathBuf,
    text: String,
}

#[derive(Serialize)]
pub struct Formats {
    folder: PathBuf,
    files: Vec<FormatFile>,
    /// Files that could not be read, with the reason.
    problems: Vec<String>,
}

/// Creates the folder and gives the page access to it.
fn folder(app: &AppHandle) -> Result<PathBuf> {
    let folder = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?
        .join(FOLDER);
    fs::create_dir_all(&folder).map_err(|error| error.to_string())?;
    app.fs_scope()
        .allow_directory(&folder, false)
        .map_err(|error| error.to_string())?;
    Ok(folder)
}

fn is_format(path: &Path) -> bool {
    path.is_file()
        && path
            .extension()
            .and_then(|extension| extension.to_str())
            .is_some_and(|extension| {
                extension.eq_ignore_ascii_case("yaml") || extension.eq_ignore_ascii_case("yml")
            })
}

/// All format files, by name.
#[tauri::command]
pub fn sort_formats(app: AppHandle) -> Result<Formats> {
    let folder = folder(&app)?;
    let mut paths: Vec<PathBuf> = fs::read_dir(&folder)
        .map_err(|error| error.to_string())?
        .filter_map(|entry| entry.ok().map(|entry| entry.path()))
        .filter(|path| is_format(path))
        .collect();
    paths.sort();
    let mut files = Vec::new();
    let mut problems = Vec::new();
    for path in paths {
        let name = path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned();
        match fs::read_to_string(&path) {
            Ok(text) => files.push(FormatFile { name, path, text }),
            Err(error) => problems.push(format!("{name}: {error}")),
        }
    }
    Ok(Formats {
        folder,
        files,
        problems,
    })
}

/// Shows the folder in the Finder or the Explorer.
#[tauri::command]
pub fn open_sort_formats(app: AppHandle) -> Result<()> {
    let folder = folder(&app)?;
    #[cfg(target_os = "macos")]
    let program = "open";
    #[cfg(target_os = "windows")]
    let program = "explorer";
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let program = "xdg-open";
    Command::new(program)
        .arg(&folder)
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn takes_yaml_files_only() {
        let folder = std::env::temp_dir().join(format!("nabuedit-formats-{}", std::process::id()));
        fs::create_dir_all(folder.join("sub.yaml")).unwrap();
        for name in ["a.yaml", "b.YML", "c.json"] {
            fs::write(folder.join(name), "name: x\n").unwrap();
        }
        let found: Vec<bool> = ["a.yaml", "b.YML", "c.json", "sub.yaml"]
            .iter()
            .map(|name| is_format(&folder.join(name)))
            .collect();
        fs::remove_dir_all(&folder).unwrap();
        assert_eq!(found, [true, true, false, false]);
    }
}
