//! Keeps the state of a cluster object from before NabuEdit changes it, until the user has it deleted.
//!
//! The files hold whole objects, Secrets included. They are not encrypted, only closed to other users.

use std::fs::{self, DirBuilder, OpenOptions};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};
use tauri::{AppHandle, Manager};

type Result<T> = std::result::Result<T, String>;

/// All backups without the objects themselves, newest first.
#[tauri::command(async)]
pub fn kube_backups(app: AppHandle) -> Result<Vec<Value>> {
    list(&folder(&app)?).map_err(|error| error.to_string())
}

/// The object of a backup.
#[tauri::command(async)]
pub fn kube_backup(app: AppHandle, id: String) -> Result<Value> {
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err(format!("invalid backup: {id}"));
    }
    let file = folder(&app)?.join(format!("{id}.json"));
    Ok(read(&file).map_err(|error| error.to_string())?["object"].take())
}

#[tauri::command(async)]
pub fn delete_kube_backups(app: AppHandle) -> Result<()> {
    delete(&folder(&app)?).map_err(|error| error.to_string())
}

/// Local to the computer: the settings folder of Windows travels with the user's profile.
pub fn folder(app: &AppHandle) -> Result<PathBuf> {
    let data = app.path().app_local_data_dir();
    data.map(|directory| directory.join("cluster-backups"))
        .map_err(|error| error.to_string())
}

/// Returns once the backup is on the disk. `place` names the object and the entry.
pub fn store(folder: &Path, place: &Value, object: &Value) -> io::Result<PathBuf> {
    let mut builder = DirBuilder::new();
    builder.recursive(true);
    #[cfg(unix)]
    std::os::unix::fs::DirBuilderExt::mode(&mut builder, 0o700);
    builder.create(folder)?;

    let now = SystemTime::now().duration_since(UNIX_EPOCH);
    let mut time = now.map_or(0, |time| time.as_millis() as u64);
    loop {
        let path = folder.join(format!("{time}.json"));
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = match options.open(&path) {
            Err(error) if error.kind() == ErrorKind::AlreadyExists => {
                time += 1;
                continue;
            }
            other => other?,
        };
        let content = json!({ "time": time, "place": place, "object": object }).to_string();
        let written = file
            .write_all(content.as_bytes())
            .and_then(|()| file.sync_all());
        if let Err(error) = written {
            let _ = fs::remove_file(&path);
            return Err(error);
        }
        return Ok(path);
    }
}

fn list(folder: &Path) -> io::Result<Vec<Value>> {
    let files = match fs::read_dir(folder) {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(vec![]),
        other => other?,
    };
    let mut backups = vec![];
    for file in files {
        let path = file?.path();
        let Some(id) = path.file_stem().and_then(|stem| stem.to_str()) else {
            continue;
        };
        // One that cannot be read still counts, so that it gets deleted with the others.
        let content = read(&path).unwrap_or_default();
        backups.push(json!({ "id": id, "time": content["time"], "place": content["place"] }));
    }
    backups.sort_by_key(|backup| std::cmp::Reverse(backup["time"].as_u64()));
    Ok(backups)
}

fn read(path: &Path) -> io::Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}

fn delete(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(error) if error.kind() == ErrorKind::NotFound => Ok(()),
        other => other,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_every_state_until_all_are_deleted() {
        let folder = std::env::temp_dir().join(format!("nabuedit-backups-{}", std::process::id()));
        let _ = fs::remove_dir_all(&folder);
        assert_eq!(list(&folder).unwrap(), Vec::<Value>::new());

        let paths = ["a", "b", "c"].map(|value| {
            let object = json!({ "data": { "k": value } });
            store(&folder, &json!({ "name": value }), &object).unwrap()
        });
        assert_eq!(read(&paths[1]).unwrap()["object"]["data"]["k"], "b");
        fs::write(folder.join("1.json"), "{").unwrap();
        let listed = list(&folder).unwrap();
        let names: Vec<_> = listed.iter().map(|b| b["place"]["name"].as_str()).collect();
        assert_eq!(names, [Some("c"), Some("b"), Some("a"), None]);
        assert!(listed.iter().all(|backup| backup.get("object").is_none()));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mode = |path: &Path| fs::metadata(path).unwrap().permissions().mode() & 0o777;
            assert_eq!((mode(&folder), mode(&paths[0])), (0o700, 0o600));
        }

        delete(&folder).unwrap();
        assert!(!folder.exists());
        delete(&folder).unwrap();
    }
}
