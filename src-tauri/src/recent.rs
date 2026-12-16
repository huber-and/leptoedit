//! The list behind "Zuletzt geöffnet". It holds paths only, newest first.
//!
//! It lives here and not in the page, because an entry gives access to its file after a restart.
//! So only files the page may already access get onto the list.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use tauri::{AppHandle, Manager, State};
use tauri_plugin_fs::FsExt;

const LIMIT: usize = 10;

/// `None` until the list is first needed.
#[derive(Default)]
pub struct RecentFiles(Mutex<Option<Vec<PathBuf>>>);

type Result<T> = std::result::Result<T, String>;

#[tauri::command(async)]
pub fn recent_files(app: AppHandle, recent: State<RecentFiles>) -> Result<Vec<PathBuf>> {
    change(&app, &recent, |_| ())
}

#[tauri::command(async)]
pub fn remember_file(
    app: AppHandle,
    recent: State<RecentFiles>,
    path: PathBuf,
) -> Result<Vec<PathBuf>> {
    let allowed = app.fs_scope().is_allowed(&path) && !is_temporary(&path);
    change(&app, &recent, |list| {
        if allowed {
            add(list, path);
        }
    })
}

#[tauri::command(async)]
pub fn clear_recent(app: AppHandle, recent: State<RecentFiles>) -> Result<Vec<PathBuf>> {
    change(&app, &recent, Vec::clear)
}

/// Gives the page access to a file on the list. Returns false, and drops the entry, if it is gone.
#[tauri::command(async)]
pub fn allow_recent(app: AppHandle, recent: State<RecentFiles>, path: PathBuf) -> Result<bool> {
    if !recent_files(app.clone(), recent.clone())?.contains(&path) {
        return Ok(false);
    }
    if path.is_file() {
        app.fs_scope()
            .allow_file(&path)
            .map_err(|error| error.to_string())?;
        return Ok(true);
    }
    change(&app, &recent, |list| list.retain(|entry| *entry != path))?;
    Ok(false)
}

fn change(
    app: &AppHandle,
    recent: &RecentFiles,
    edit: impl FnOnce(&mut Vec<PathBuf>),
) -> Result<Vec<PathBuf>> {
    let directory = app
        .path()
        .app_config_dir()
        .map_err(|error| error.to_string())?;
    let file = directory.join("recent.json");
    let mut guard = recent.0.lock().unwrap();
    let list = guard.get_or_insert_with(|| load(&file));
    let before = list.clone();
    edit(list);
    if *list != before {
        store(&file, list).map_err(|error| error.to_string())?;
    }
    Ok(list.clone())
}

/// A missing or damaged list is no reason to bother anyone.
fn load(file: &Path) -> Vec<PathBuf> {
    fs::read(file)
        .ok()
        .and_then(|json| serde_json::from_slice(&json).ok())
        .unwrap_or_default()
}

fn store(file: &Path, list: &[PathBuf]) -> std::io::Result<()> {
    if list.is_empty() {
        return fs::remove_file(file);
    }
    if let Some(directory) = file.parent() {
        fs::create_dir_all(directory)?;
    }
    crate::save::write(file, &serde_json::to_vec_pretty(list)?)
}

fn add(list: &mut Vec<PathBuf>, path: PathBuf) {
    list.retain(|entry| *entry != path);
    list.insert(0, path);
    list.truncate(LIMIT);
}

/// Files such as those of `kubectl edit` are gone as soon as they are closed.
fn is_temporary(path: &Path) -> bool {
    let directory = std::env::temp_dir();
    // macOS names the folder through a symbolic link, and the path may come either way.
    path.starts_with(&directory)
        || matches!(
            (fs::canonicalize(path), fs::canonicalize(&directory)),
            (Ok(path), Ok(directory)) if path.starts_with(&directory)
        )
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_the_newest_files_once() {
        let mut list = Vec::new();
        for number in 0..12 {
            add(&mut list, PathBuf::from(format!("/{number}")));
        }
        add(&mut list, PathBuf::from("/5"));
        assert_eq!(list.len(), LIMIT);
        assert_eq!(list[..2], [PathBuf::from("/5"), PathBuf::from("/11")]);
        assert_eq!(list.iter().filter(|path| path.ends_with("5")).count(), 1);
    }

    #[test]
    fn survives_a_restart_and_leaves_nothing_when_cleared() {
        let file = std::env::temp_dir().join(format!("recent-{}/r.json", std::process::id()));
        let list = vec![PathBuf::from("/ä b")];
        store(&file, &list).unwrap();
        assert_eq!(load(&file), list);
        store(&file, &[]).unwrap();
        assert!(!file.exists());
        assert!(load(&file).is_empty());
        fs::remove_dir(file.parent().unwrap()).unwrap();
    }

    #[test]
    fn skips_temporary_files() {
        assert!(is_temporary(&std::env::temp_dir().join("x.yaml")));
        assert!(!is_temporary(Path::new("/Users/x.yaml")));
    }
}
