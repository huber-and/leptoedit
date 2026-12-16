//! Writes files so that an interrupted save leaves the old content in place.
//!
//! The bytes go to a temporary file in the same folder, which then takes the place of the original.
//! Where that would lose something, such as a hard link or a foreign owner, or where the folder does
//! not allow new files, the original is overwritten as before.

use std::borrow::Cow;
use std::collections::hash_map::RandomState;
use std::fs::{self, File, OpenOptions};
use std::hash::{BuildHasher, Hasher};
use std::io::{self, ErrorKind, Write};
use std::path::{Path, PathBuf};

use tauri::ipc::{InvokeBody, Request};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

/// The path comes percent-encoded in a header, because the body holds the bytes.
#[tauri::command(async)]
pub fn save_file(app: AppHandle, request: Request) -> Result<(), String> {
    let path = request.headers().get("path").ok_or("missing path")?;
    let path = percent_encoding::percent_decode(path.as_bytes())
        .decode_utf8()
        .map_err(|error| error.to_string())?;
    let path = Path::new(path.as_ref());
    if !app.fs_scope().is_allowed(path) && !is_settings_file(&app, path) {
        return Err(format!("no access to {}", path.display()));
    }
    let bytes = match request.body() {
        InvokeBody::Raw(bytes) => Cow::Borrowed(bytes),
        // Tauri falls back to JSON when its own protocol is not available.
        InvokeBody::Json(json) => Cow::Owned(
            serde_json::from_value::<Vec<u8>>(json.clone()).map_err(|error| error.to_string())?,
        ),
    };
    write(path, &bytes).map_err(|error| error.to_string())
}

fn is_settings_file(app: &AppHandle, path: &Path) -> bool {
    app.path()
        .app_config_dir()
        .is_ok_and(|directory| path == directory.join("settings.json"))
}

pub fn write(path: &Path, bytes: &[u8]) -> io::Result<()> {
    // A symbolic link stays one, and the file it points to changes.
    let target = match fs::canonicalize(path) {
        Ok(target) => target,
        Err(_) if fs::symlink_metadata(path).is_ok() => return fs::write(path, bytes),
        Err(_) => path.to_path_buf(),
    };
    let original = match OpenOptions::new().write(true).open(&target) {
        Ok(file) => Some(file),
        Err(error) if error.kind() == ErrorKind::NotFound => None,
        // Replacing would get around a write protection.
        Err(error) => return Err(error),
    };
    if original.as_ref().is_some_and(is_special) {
        drop(original);
        return fs::write(&target, bytes);
    }
    drop(original);

    let temporary = temporary_path(&target);
    match prepare(&target, &temporary, bytes) {
        Ok(true) => {}
        Ok(false) => {
            let _ = fs::remove_file(&temporary);
            return fs::write(&target, bytes);
        }
        Err(error) => {
            let _ = fs::remove_file(&temporary);
            return Err(error);
        }
    }
    match replace(&target, &temporary) {
        Ok(()) => Ok(()),
        // For example because another program keeps the file open on Windows.
        Err(_) if target.exists() => {
            let result = fs::write(&target, bytes);
            // After a failure the temporary file is the only complete version.
            if result.is_ok() {
                let _ = fs::remove_file(&temporary);
            }
            result
        }
        Err(_) => fs::rename(&temporary, &target),
    }
}

/// Pipes and devices cannot be replaced, and a file with several hard links would lose them.
fn is_special(file: &File) -> bool {
    let Ok(metadata) = file.metadata() else {
        return true;
    };
    #[cfg(unix)]
    if std::os::unix::fs::MetadataExt::nlink(&metadata) > 1 {
        return true;
    }
    !metadata.is_file()
}

/// Hidden, and not predictable, so nobody can put a link there beforehand.
fn temporary_path(target: &Path) -> PathBuf {
    let random = RandomState::new().build_hasher().finish();
    target.with_file_name(format!(".nabuedit-{random:016x}.tmp"))
}

/// Returns false if the folder or the owner of the file rules out replacing it.
fn prepare(target: &Path, temporary: &Path, bytes: &[u8]) -> io::Result<bool> {
    let mut file = match OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(temporary)
    {
        Ok(file) => file,
        Err(error)
            if matches!(
                error.kind(),
                ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem
            ) && target.exists() =>
        {
            return Ok(false)
        }
        Err(error) => return Err(error),
    };
    #[cfg(unix)]
    if let Ok(metadata) = fs::metadata(target) {
        if !keep_owner(&metadata, &file)? {
            return Ok(false);
        }
        drop(file);
        // Takes permissions along, and on macOS also tags and access lists.
        fs::remove_file(temporary)?;
        fs::copy(target, temporary)?;
        file = OpenOptions::new()
            .write(true)
            .truncate(true)
            .open(temporary)?;
        keep_owner(&metadata, &file)?;
    }
    file.write_all(bytes)?;
    #[cfg(target_os = "macos")]
    if let Ok(created) = fs::metadata(target).and_then(|metadata| metadata.created()) {
        use std::os::darwin::fs::FileTimesExt;
        let _ = file.set_times(fs::FileTimes::new().set_created(created));
    }
    file.sync_all()?;
    Ok(true)
}

#[cfg(unix)]
fn keep_owner(original: &fs::Metadata, file: &File) -> io::Result<bool> {
    use std::os::unix::fs::{fchown, MetadataExt};
    let current = file.metadata()?;
    Ok(
        (current.uid() == original.uid() && current.gid() == original.gid())
            || fchown(file, Some(original.uid()), Some(original.gid())).is_ok(),
    )
}

#[cfg(not(windows))]
fn replace(target: &Path, temporary: &Path) -> io::Result<()> {
    fs::rename(temporary, target)?;
    // Makes the exchange itself survive a power failure. Not every file system can do that.
    if let Some(directory) = target.parent() {
        let _ = File::open(directory).and_then(|directory| directory.sync_all());
    }
    Ok(())
}

/// Keeps attributes and access rights of the original.
#[cfg(windows)]
fn replace(target: &Path, temporary: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{
        ReplaceFileW, REPLACEFILE_IGNORE_ACL_ERRORS, REPLACEFILE_IGNORE_MERGE_ERRORS,
    };
    if !target.exists() {
        return fs::rename(temporary, target);
    }
    let wide = |path: &Path| -> Vec<u16> { path.as_os_str().encode_wide().chain([0]).collect() };
    let (target, temporary) = (wide(target), wide(temporary));
    // SAFETY: both paths end with a zero and live until the call returns.
    let replaced = unsafe {
        ReplaceFileW(
            target.as_ptr(),
            temporary.as_ptr(),
            std::ptr::null(),
            REPLACEFILE_IGNORE_MERGE_ERRORS | REPLACEFILE_IGNORE_ACL_ERRORS,
            std::ptr::null(),
            std::ptr::null(),
        )
    };
    if replaced == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A folder of its own for each test, removed at the end.
    struct Folder(PathBuf);

    impl Folder {
        fn new() -> Self {
            let random = RandomState::new().build_hasher().finish();
            let path = std::env::temp_dir().join(format!("nabuedit-save-{random:x}"));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn file(&self, content: &str) -> PathBuf {
            let path = self.0.join("ä b.txt");
            fs::write(&path, content).unwrap();
            path
        }

        fn names(&self) -> usize {
            fs::read_dir(&self.0).unwrap().count()
        }
    }

    impl Drop for Folder {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn creates_and_replaces_without_leftovers() {
        let folder = Folder::new();
        let path = folder.0.join("new.txt");
        write(&path, b"one").unwrap();
        write(&path, b"2").unwrap();
        assert_eq!(fs::read(&path).unwrap(), b"2");
        assert_eq!(folder.names(), 1);
    }

    #[test]
    fn refuses_a_write_protected_file() {
        let folder = Folder::new();
        let path = folder.file("old");
        let mut permissions = fs::metadata(&path).unwrap().permissions();
        permissions.set_readonly(true);
        fs::set_permissions(&path, permissions.clone()).unwrap();
        assert!(write(&path, b"new").is_err());
        assert_eq!(fs::read(&path).unwrap(), b"old");
        assert_eq!(folder.names(), 1);
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
        fs::set_permissions(&path, permissions).unwrap();
    }

    #[test]
    fn saves_while_another_program_reads() {
        let folder = Folder::new();
        let path = folder.file("old");
        let reader = File::open(&path).unwrap();
        write(&path, b"new").unwrap();
        drop(reader);
        assert_eq!(fs::read(&path).unwrap(), b"new");
        assert_eq!(folder.names(), 1);
    }

    #[cfg(unix)]
    mod unix {
        use super::*;
        use std::os::unix::fs::{symlink, MetadataExt, PermissionsExt};

        #[test]
        fn keeps_permissions() {
            let folder = Folder::new();
            let path = folder.file("old");
            fs::set_permissions(&path, fs::Permissions::from_mode(0o750)).unwrap();
            let before = fs::metadata(&path).unwrap();
            write(&path, b"new").unwrap();
            let after = fs::metadata(&path).unwrap();
            assert_eq!(after.mode() & 0o7777, 0o750);
            assert_ne!(after.ino(), before.ino());
        }

        #[test]
        fn follows_links() {
            let folder = Folder::new();
            let path = folder.file("old");
            let link = folder.0.join("link");
            symlink(&path, &link).unwrap();
            write(&link, b"new").unwrap();
            assert!(fs::symlink_metadata(&link).unwrap().is_symlink());
            assert_eq!(fs::read(&path).unwrap(), b"new");
        }

        #[test]
        fn keeps_hard_links() {
            let folder = Folder::new();
            let path = folder.file("old");
            let other = folder.0.join("other");
            fs::hard_link(&path, &other).unwrap();
            write(&path, b"new").unwrap();
            assert_eq!(fs::read(&other).unwrap(), b"new");
        }

        #[test]
        fn overwrites_where_no_new_file_is_allowed() {
            let folder = Folder::new();
            let path = folder.file("old");
            fs::set_permissions(&folder.0, fs::Permissions::from_mode(0o500)).unwrap();
            let result = write(&path, b"new");
            fs::set_permissions(&folder.0, fs::Permissions::from_mode(0o700)).unwrap();
            result.unwrap();
            assert_eq!(fs::read(&path).unwrap(), b"new");
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn keeps_tags_and_creation_date() {
        use std::process::Command;
        let folder = Folder::new();
        let path = folder.file("old");
        let xattr = |args: &[&str]| {
            let output = Command::new("/usr/bin/xattr")
                .args(args)
                .arg(&path)
                .output();
            String::from_utf8(output.unwrap().stdout).unwrap()
        };
        Command::new("/usr/bin/xattr")
            .args(["-w", "nabuedit.test", "kept"])
            .arg(&path)
            .status()
            .unwrap();
        let created = fs::metadata(&path).unwrap().created().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(20));
        write(&path, b"new").unwrap();
        assert_eq!(xattr(&["-p", "nabuedit.test"]).trim(), "kept");
        assert_eq!(fs::metadata(&path).unwrap().created().unwrap(), created);
    }
}
