//! The `leptoedit` terminal command: `leptoedit --cli [--wait] [files]`.
//!
//! It hands the files to the app and, with `--wait`, returns once their tabs are closed. For that it
//! leaves a small file per path that the app deletes. The app holds a lock while it runs, so the
//! command also returns when the app quits or crashes.

use std::fs::{self, File};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::thread::sleep;
use std::time::{Duration, Instant};

const USAGE: &str = "Usage: leptoedit [--wait] [file ...]\n\n  -w, --wait   return only after the files are closed in Leptoedit";
const START_TIMEOUT: Duration = Duration::from_secs(20);

fn exchange_dir() -> PathBuf {
    std::env::temp_dir().join("leptoedit-cli")
}

fn lock_file() -> std::io::Result<File> {
    fs::create_dir_all(exchange_dir())?;
    File::options()
        .create(true)
        .truncate(false)
        .write(true)
        .open(exchange_dir().join("app.lock"))
}

/// Holds the lock until the process ends.
pub fn announce_app() {
    std::thread::spawn(|| {
        if let Ok(file) = lock_file() {
            if file.lock().is_ok() {
                loop {
                    std::thread::park();
                }
            }
        }
    });
}

/// Lets every command waiting for `path` return.
pub fn release_waiters(path: &Path) {
    let wanted = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    for entry in fs::read_dir(exchange_dir()).into_iter().flatten().flatten() {
        let marker = entry.path();
        if marker
            .extension()
            .is_none_or(|extension| extension != "wait")
        {
            continue;
        }
        let Ok(content) = fs::read_to_string(&marker) else {
            continue;
        };
        let waiting = PathBuf::from(content);
        if fs::canonicalize(&waiting).unwrap_or(waiting) == wanted {
            let _ = fs::remove_file(marker);
        }
    }
}

pub fn run(args: impl Iterator<Item = String>) -> i32 {
    let mut wait = false;
    let mut only_files = false;
    let mut files = Vec::new();
    for arg in args {
        match arg.as_str() {
            "--" if !only_files => only_files = true,
            "-w" | "--wait" if !only_files => wait = true,
            "-h" | "--help" if !only_files => {
                println!("{USAGE}");
                return 0;
            }
            option if option.starts_with('-') && !only_files => {
                eprintln!("leptoedit: unknown option {option}\n{USAGE}");
                return 2;
            }
            file => match std::path::absolute(file) {
                Ok(path) if path.is_file() => files.push(path),
                _ => {
                    eprintln!("leptoedit: {file}: no such file");
                    return 1;
                }
            },
        }
    }
    match open(&files, wait) {
        Ok(()) => 0,
        Err(error) => {
            eprintln!("leptoedit: {error}");
            1
        }
    }
}

fn open(files: &[PathBuf], wait: bool) -> std::io::Result<()> {
    let mut markers = Vec::new();
    if wait {
        fs::create_dir_all(exchange_dir())?;
        for (index, file) in files.iter().enumerate() {
            let marker = exchange_dir().join(format!("{}-{index}.wait", std::process::id()));
            fs::write(&marker, file.to_string_lossy().as_bytes())?;
            markers.push(marker);
        }
    }
    let result = launch(files).and_then(|()| wait_for(&markers));
    for marker in markers {
        let _ = fs::remove_file(marker);
    }
    result
}

#[cfg(target_os = "macos")]
fn launch(files: &[PathBuf]) -> std::io::Result<()> {
    let executable = fs::canonicalize(std::env::current_exe()?)?;
    let bundle = executable
        .ancestors()
        .find(|path| path.extension().is_some_and(|extension| extension == "app"))
        .ok_or_else(|| std::io::Error::other("not running from an app bundle"))?;
    let status = Command::new("/usr/bin/open")
        .arg("-a")
        .arg(bundle)
        .args(files)
        .status()?;
    if status.success() {
        Ok(())
    } else {
        Err(std::io::Error::other("could not start the app"))
    }
}

#[cfg(not(target_os = "macos"))]
fn launch(files: &[PathBuf]) -> std::io::Result<()> {
    // A running instance takes over the files, see the single-instance plugin in main.rs.
    Command::new(std::env::current_exe()?)
        .args(files)
        .spawn()
        .map(|_| ())
}

fn wait_for(markers: &[PathBuf]) -> std::io::Result<()> {
    let started = Instant::now();
    let mut seen_running = false;
    while markers.iter().any(|marker| marker.exists()) {
        let app_is_running = lock_file()?.try_lock().is_err();
        seen_running |= app_is_running;
        if seen_running && !app_is_running {
            return Ok(());
        }
        if !seen_running && started.elapsed() > START_TIMEOUT {
            return Err(std::io::Error::other("the app did not start"));
        }
        sleep(Duration::from_millis(200));
    }
    Ok(())
}
