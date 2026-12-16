//! Reads ConfigMaps and Secrets, and changes single entries of them, through the installed `kubectl`, which also takes care of signing in.
//! The page names an object, never a command: every argument is put together here. Only `kube_write` changes anything.

use std::env;
use std::ffi::OsString;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Map, Value};
use tauri::AppHandle;

use crate::kube_backups;

/// Long enough for a plugin that signs in through the browser.
pub const TIMEOUT: Duration = Duration::from_secs(90);

/// Apps started from the Finder do not get the `PATH` of the shell.
const USUAL_FOLDERS: [&str; 8] = [
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "~/.rd/bin",
    "~/.docker/bin",
    "~/.local/bin",
    "~/bin",
    "~/.asdf/shims",
    "~/google-cloud-sdk/bin",
];

/// The contexts of the kubeconfig with the namespace each one starts in.
#[tauri::command(async)]
pub fn kube_contexts(kubectl: String, kubeconfig: String) -> Result<Value, String> {
    // Without --raw, kubectl leaves the credentials out.
    let args = ["config", "view", "--output=json"].map(String::from);
    contexts_in(&run(&kubectl, &kubeconfig, &args, None, TIMEOUT)?)
}

#[tauri::command(async)]
pub fn kube_namespaces(
    kubectl: String,
    kubeconfig: String,
    context: String,
) -> Result<Vec<String>, String> {
    let args = reading(&context, None, "namespaces", "--no-headers");
    run(&kubectl, &kubeconfig, &args, None, TIMEOUT).map(|table| first_column(&table))
}

/// Only the names. The table comes from the server, so no value is sent for it.
#[tauri::command(async)]
pub fn kube_names(
    kubectl: String,
    kubeconfig: String,
    context: String,
    namespace: String,
    kind: String,
) -> Result<Vec<String>, String> {
    let args = reading(&context, Some(&namespace), resource(&kind)?, "--no-headers");
    run(&kubectl, &kubeconfig, &args, None, TIMEOUT).map(|table| first_column(&table))
}

/// The object as JSON. It only passes through memory.
#[tauri::command(async)]
pub fn kube_object(
    kubectl: String,
    kubeconfig: String,
    context: String,
    namespace: String,
    kind: String,
    name: String,
) -> Result<String, String> {
    let args = reading(
        &context,
        Some(&namespace),
        &object_path(&kind, &name)?,
        "--output=json",
    );
    run(&kubectl, &kubeconfig, &args, None, TIMEOUT)
}

/// The entry to change. The values are in the form the object stores, so Base64 for a Secret.
#[derive(serde::Deserialize)]
pub struct Change {
    context: String,
    namespace: String,
    kind: String,
    name: String,
    key: String,
    /// What the change is based on. Nothing is written if the cluster has something else by now.
    expected: Option<String>,
    value: String,
}

/// Changes one entry after a backup of the object. Returns the current object, and leaves it alone, if the
/// entry is not what the change is based on.
#[tauri::command(async)]
pub fn kube_write(
    app: AppHandle,
    kubectl: String,
    kubeconfig: String,
    change: Change,
) -> Result<Option<Value>, String> {
    write(&kubectl, &kubeconfig, &change, &kube_backups::folder(&app)?)
}

fn write(
    kubectl: &str,
    kubeconfig: &str,
    change: &Change,
    backups: &Path,
) -> Result<Option<Value>, String> {
    let (context, namespace) = (&change.context, &change.namespace);
    let path = object_path(&change.kind, &change.name)?;
    let get = reading(context, Some(namespace), &path, "--output=json");
    let replace = [
        "replace".into(),
        // Through the standard input, because others can see the arguments of a process.
        "--filename=-".into(),
        "--output=name".into(),
        format!("--context={context}"),
        format!("--namespace={namespace}"),
        "--request-timeout=20s".into(),
    ];
    let place = json!({
        "context": context, "namespace": namespace, "kind": change.kind, "name": change.name, "key": change.key,
    });
    let mut attempts = 3;
    loop {
        let current: Value = serde_json::from_str(&run(kubectl, kubeconfig, &get, None, TIMEOUT)?)
            .map_err(|error| error.to_string())?;
        let changed = match apply(&current, change)? {
            Outcome::Already => return Ok(None),
            Outcome::Conflict => return Ok(Some(current)),
            Outcome::Changed(object) => object,
        };
        let backup = kube_backups::store(backups, &place, &current)
            .map_err(|error| format!("backup failed, nothing was written: {error}"))?;
        // The object carries its version, so the server refuses it if somebody was faster.
        let input = Some(changed.to_string());
        let Err(error) = run(kubectl, kubeconfig, &replace, input, TIMEOUT) else {
            return Ok(None);
        };
        // After any other failure, such as a lost connection, the object may have been written.
        let refused = [
            "(Conflict)",
            "(Forbidden)",
            "(NotFound)",
            "(BadRequest)",
            " is invalid: ",
        ];
        if refused.iter().any(|reason| error.contains(reason)) {
            let _ = std::fs::remove_file(backup);
        }
        attempts -= 1;
        if attempts == 0 || !error.contains("(Conflict)") {
            return Err(error);
        }
    }
}

enum Outcome {
    Already,
    Conflict,
    Changed(Value),
}

fn apply(current: &Value, change: &Change) -> Result<Outcome, String> {
    let key = change.key.as_str();
    if current["immutable"] == true {
        return Err(format!("{} {} is immutable", change.kind, change.name));
    }
    if !current["binaryData"][key].is_null() {
        return Err(format!("{key} is binary"));
    }
    let value = current["data"][key].as_str();
    if value == Some(&change.value) {
        return Ok(Outcome::Already);
    }
    if value != change.expected.as_deref() {
        return Ok(Outcome::Conflict);
    }
    let mut object = current.clone();
    if !object["data"].is_object() {
        object["data"] = Value::Object(Map::new());
    }
    object["data"][key] = change.value.clone().into();
    Ok(Outcome::Changed(object))
}

fn object_path(kind: &str, name: &str) -> Result<String, String> {
    let valid = |c: char| c.is_ascii_alphanumeric() || "-._:".contains(c);
    if name.is_empty() || !name.chars().all(valid) {
        return Err(format!("invalid name: {name}"));
    }
    Ok(format!("{}/{name}", resource(kind)?))
}

fn resource(kind: &str) -> Result<&'static str, String> {
    match kind {
        "ConfigMap" => Ok("configmaps"),
        "Secret" => Ok("secrets"),
        _ => Err(format!("unsupported kind: {kind}")),
    }
}

pub fn reading(context: &str, namespace: Option<&str>, what: &str, output: &str) -> Vec<String> {
    let mut args = vec!["get".into(), what.into(), output.into()];
    args.push(format!("--context={context}"));
    args.extend(namespace.map(|namespace| format!("--namespace={namespace}")));
    args.push("--request-timeout=20s".into());
    args
}

fn contexts_in(config: &str) -> Result<Value, String> {
    let config: Value = serde_json::from_str(config).map_err(|error| error.to_string())?;
    let contexts: Vec<Value> = config["contexts"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|entry| {
            let namespace = entry["context"]["namespace"].as_str();
            json!({ "name": entry["name"], "namespace": namespace.unwrap_or("default") })
        })
        .collect();
    Ok(json!({ "current": config["current-context"], "contexts": contexts }))
}

fn first_column(table: &str) -> Vec<String> {
    let names = table.lines().filter_map(|l| l.split_whitespace().next());
    names.map(String::from).collect()
}

pub fn run(
    kubectl: &str,
    kubeconfig: &str,
    args: &[String],
    input: Option<String>,
    timeout: Duration,
) -> Result<String, String> {
    let (program, mut child) = start(kubectl, kubeconfig, args, input.is_some())?;
    let failed = |error: std::io::Error| format!("{}: {error}", program.display());
    if let (Some(mut pipe), Some(input)) = (child.stdin.take(), input) {
        // On the side, because kubectl may answer before it has read everything.
        thread::spawn(move || pipe.write_all(input.as_bytes()));
    }
    let stdout = read_all(child.stdout.take().unwrap());
    let stderr = read_all(child.stderr.take().unwrap());
    let end = Instant::now() + timeout;
    let status = loop {
        if let Some(status) = child.try_wait().map_err(failed)? {
            break status;
        }
        if Instant::now() > end {
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("kubectl: no answer after {} s", timeout.as_secs()));
        }
        thread::sleep(Duration::from_millis(10));
    };
    let text = |bytes: thread::JoinHandle<Vec<u8>>| {
        String::from_utf8_lossy(&bytes.join().unwrap_or_default()).into_owned()
    };
    if status.success() {
        Ok(text(stdout))
    } else {
        Err(problem(&text(stderr)))
    }
}

/// Starts kubectl. Also returns where it was found.
pub fn start(
    kubectl: &str,
    kubeconfig: &str,
    args: &[String],
    with_input: bool,
) -> Result<(PathBuf, Child), String> {
    let mut folders: Vec<PathBuf> =
        env::split_paths(&env::var_os("PATH").unwrap_or_default()).collect();
    if cfg!(unix) {
        folders.extend(USUAL_FOLDERS.map(expand_home));
    }
    let program = find(kubectl.trim(), &folders)?;
    // Plugins that sign in often lie beside kubectl.
    folders.extend(program.parent().map(Path::to_path_buf));

    let mut command = Command::new(&program);
    command
        .args(args)
        .stdin(if with_input {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .env("PATH", env::join_paths(&folders).unwrap_or_default());
    if !kubeconfig.trim().is_empty() {
        command.env("KUBECONFIG", config_paths(kubeconfig.trim())?);
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // CREATE_NO_WINDOW: a console would flash up for every call.
        command.creation_flags(0x0800_0000);
    }
    let child = command
        .spawn()
        .map_err(|error| format!("{}: {error}", program.display()))?;
    Ok((program, child))
}

pub fn read_all(mut pipe: impl Read + Send + 'static) -> thread::JoinHandle<Vec<u8>> {
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.read_to_end(&mut bytes);
        bytes
    })
}

/// The start of what kubectl reports, without its internal log lines such as `E1216 11:40:00.123 …`.
pub fn problem(stderr: &str) -> String {
    let is_log = |line: &str| {
        let mut chars = line.chars();
        matches!(chars.next(), Some('E' | 'W' | 'I'))
            && line.len() > 5
            && chars.take(4).all(|c| c.is_ascii_digit())
    };
    let lines: Vec<&str> = stderr
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty() && !is_log(line))
        .take(2)
        .collect();
    if lines.is_empty() {
        "kubectl failed".into()
    } else {
        lines.join(" ")
    }
}

fn find(configured: &str, folders: &[PathBuf]) -> Result<PathBuf, String> {
    if !configured.is_empty() {
        let path = expand_home(configured);
        return if path.is_file() {
            Ok(path)
        } else {
            Err(format!("kubectl not found: {}", path.display()))
        };
    }
    let name = format!("kubectl{}", env::consts::EXE_SUFFIX);
    folders
        .iter()
        .map(|folder| folder.join(&name))
        .find(|path| path.is_file())
        .ok_or_else(|| "kubectl not found".into())
}

/// Several files are separated as in `KUBECONFIG`. kubectl itself says nothing about a missing one.
fn config_paths(configured: &str) -> Result<OsString, String> {
    let paths: Vec<PathBuf> = env::split_paths(configured)
        .map(|path| expand_home(&path.to_string_lossy()))
        .collect();
    if let Some(missing) = paths.iter().find(|path| !path.is_file()) {
        return Err(format!("kubeconfig not found: {}", missing.display()));
    }
    env::join_paths(paths).map_err(|error| error.to_string())
}

fn expand_home(path: &str) -> PathBuf {
    match (path.strip_prefix("~/"), env::home_dir()) {
        (Some(rest), Some(home)) => home.join(rest),
        _ => path.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_contexts() {
        let config = r#"{"current-context":"b","contexts":[
            {"name":"a","context":{"cluster":"x","namespace":"shop"}},{"name":"b","context":{"cluster":"y"}}]}"#;
        let expected = json!({"current":"b","contexts":[
            {"name":"a","namespace":"shop"},{"name":"b","namespace":"default"}]});
        assert_eq!(contexts_in(config).unwrap(), expected);
        // What kubectl prints without any kubeconfig.
        let empty = r#"{"contexts":null,"current-context":""}"#;
        assert_eq!(
            contexts_in(empty).unwrap(),
            json!({"current":"","contexts":[]})
        );
    }

    #[test]
    fn refuses_anything_but_names_and_the_two_kinds() {
        let object = |kind: &str, name: &str| {
            let empty = String::new;
            kube_object(empty(), empty(), empty(), empty(), kind.into(), name.into())
        };
        assert!(object("Pod", "a").unwrap_err().contains("kind"));
        for name in ["", "a b", "a,b", "a/b", "a\n"] {
            assert!(object("Secret", name).unwrap_err().contains("name"));
        }
    }

    #[test]
    fn reports_the_message_and_not_the_log() {
        let refused = "E1216 11:40:00.123456   123 memcache.go:265] \"Unhandled Error\"\n\
            The connection to the server 127.0.0.1:1 was refused\n";
        assert_eq!(
            problem(refused),
            "The connection to the server 127.0.0.1:1 was refused"
        );
        assert_eq!(
            problem("Error from server (Forbidden): x\n"),
            "Error from server (Forbidden): x"
        );
        assert_eq!(problem("\n"), "kubectl failed");
    }

    #[test]
    fn names_what_is_missing() {
        let call =
            |kubectl: &str, config: &str| run(kubectl, config, &[], None, TIMEOUT).unwrap_err();
        assert!(call("/no/kubectl", "").contains("/no/kubectl"));
        let program = env::current_exe().unwrap();
        assert!(call(program.to_str().unwrap(), "/no/config").contains("/no/config"));
        assert!(find("", &["/no".into()]).is_err());
    }

    fn change(expected: Option<&str>, value: &str) -> Change {
        Change {
            context: "c".into(),
            namespace: "n".into(),
            kind: "ConfigMap".into(),
            name: "app".into(),
            key: "a.yaml".into(),
            expected: expected.map(Into::into),
            value: value.into(),
        }
    }

    #[test]
    fn changes_one_entry_and_only_from_the_expected_value() {
        let object = json!({"kind":"ConfigMap","metadata":{"resourceVersion":"7"},"data":{"a.yaml":"old","b":"1"}});
        let Outcome::Changed(changed) = apply(&object, &change(Some("old"), "new")).unwrap() else {
            panic!()
        };
        let expected = json!({"kind":"ConfigMap","metadata":{"resourceVersion":"7"},"data":{"a.yaml":"new","b":"1"}});
        assert_eq!(changed, expected);
        let outcome = |expected, value| apply(&object, &change(expected, value)).unwrap();
        assert!(matches!(outcome(Some("other"), "new"), Outcome::Conflict));
        assert!(matches!(outcome(None, "new"), Outcome::Conflict));
        assert!(matches!(outcome(Some("other"), "old"), Outcome::Already));

        let empty = json!({"data":null});
        let added = apply(&empty, &change(None, "x")).unwrap();
        assert!(matches!(added, Outcome::Changed(object) if object["data"]["a.yaml"] == "x"));
        let immutable = json!({"immutable":true,"data":{"a.yaml":"old"}});
        assert!(apply(&immutable, &change(Some("old"), "new")).is_err());
        let binary = json!({"binaryData":{"a.yaml":"AP8="}});
        assert!(apply(&binary, &change(None, "new")).is_err());
    }

    #[cfg(unix)]
    mod with_a_script {
        use super::*;
        use std::fs;
        use std::os::unix::fs::PermissionsExt;

        fn script(name: &str, body: &str) -> PathBuf {
            let folder =
                env::temp_dir().join(format!("nabuedit-kube-{name}-{}", std::process::id()));
            fs::create_dir_all(&folder).unwrap();
            let path = folder.join("kubectl");
            fs::write(&path, format!("#!/bin/sh\n{body}\n")).unwrap();
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            path
        }

        fn remove(script: &Path) {
            fs::remove_dir_all(script.parent().unwrap()).unwrap();
        }

        #[test]
        fn passes_arguments_config_and_path() {
            let kubectl = script("args", r#"printf '%s\n' "$@" "$KUBECONFIG" "$PATH""#);
            let config = kubectl.to_str().unwrap();
            let args = reading("my ctx", Some("shop"), "secrets/a", "--output=json");
            let output = run(config, config, &args, None, TIMEOUT).unwrap();
            let lines: Vec<&str> = output.lines().collect();
            assert_eq!(
                lines[..7],
                [
                    "get",
                    "secrets/a",
                    "--output=json",
                    "--context=my ctx",
                    "--namespace=shop",
                    "--request-timeout=20s",
                    config
                ]
            );
            let folder = kubectl.parent().unwrap().to_str().unwrap();
            assert!(lines[7].contains(folder) && lines[7].contains("/opt/homebrew/bin"));
            remove(&kubectl);
        }

        /// A cluster with one object in `object.json`. `replace` runs first when something is written.
        fn cluster(name: &str, replace: &str) -> (PathBuf, PathBuf) {
            let kubectl = script(
                name,
                &format!(
                    r#"cd "$(dirname "$0")"
if [ "$1" = get ]; then cat object.json; exit; fi
echo "$@" >> args
{replace}
cat > object.json"#
                ),
            );
            let folder = kubectl.parent().unwrap().to_path_buf();
            let object = json!({"metadata":{"name":"app"},"data":{"a.yaml":"old"}});
            fs::write(folder.join("object.json"), object.to_string()).unwrap();
            (kubectl, folder)
        }

        fn backups(folder: &Path) -> usize {
            fs::read_dir(folder.join("backups")).map_or(0, |files| files.count())
        }

        #[test]
        fn writes_after_a_backup_and_keeps_the_value_out_of_the_arguments() {
            let (kubectl, folder) = cluster("write", "");
            let write = |change: &Change| {
                super::write(
                    kubectl.to_str().unwrap(),
                    "",
                    change,
                    &folder.join("backups"),
                )
            };
            let large = "secret".repeat(100_000);
            assert_eq!(write(&change(Some("old"), &large)), Ok(None));
            let object: Value =
                serde_json::from_slice(&fs::read(folder.join("object.json")).unwrap()).unwrap();
            assert_eq!(object["data"]["a.yaml"], large.as_str());
            let args = fs::read_to_string(folder.join("args")).unwrap();
            assert!(args.starts_with("replace --filename=- ") && !args.contains("secret"));
            assert_eq!(backups(&folder), 1);

            // Based on a state that is gone: nothing is written, and the current one comes back.
            let conflict = write(&change(Some("old"), "x")).unwrap().unwrap();
            assert_eq!(conflict["data"]["a.yaml"], large.as_str());
            assert_eq!(backups(&folder), 1);
            remove(&kubectl);
        }

        #[test]
        fn keeps_the_backup_only_when_something_may_have_been_written() {
            for (name, error, calls, kept) in [
                ("conflict", "Error from server (Conflict): x", 3, 0),
                ("forbidden", "Error from server (Forbidden): x", 1, 0),
                (
                    "invalid",
                    "The ConfigMap \"app\" is invalid: []: Too long",
                    1,
                    0,
                ),
                ("lost", "Unable to connect to the server: EOF", 1, 1),
            ] {
                let (kubectl, folder) = cluster(name, &format!("echo '{error}' >&2; exit 1"));
                let result = super::write(
                    kubectl.to_str().unwrap(),
                    "",
                    &change(Some("old"), "new"),
                    &folder.join("backups"),
                );
                assert_eq!(result, Err(error.into()));
                let args = fs::read_to_string(folder.join("args")).unwrap();
                assert_eq!((args.lines().count(), backups(&folder)), (calls, kept));
                remove(&kubectl);
            }
        }

        #[test]
        fn writes_nothing_without_a_backup() {
            let (kubectl, folder) = cluster("nobackup", "");
            fs::write(folder.join("backups"), "in the way").unwrap();
            let result = super::write(
                kubectl.to_str().unwrap(),
                "",
                &change(Some("old"), "new"),
                &folder.join("backups"),
            );
            assert!(result.unwrap_err().contains("nothing was written"));
            assert!(!folder.join("args").exists());
            remove(&kubectl);
        }

        #[test]
        fn takes_large_output_and_stops_a_hanging_call() {
            let kubectl = script("large", "head -c 3000000 /dev/zero | tr '\\0' 'x'");
            let output = run(kubectl.to_str().unwrap(), "", &[], None, TIMEOUT).unwrap();
            assert_eq!(output.len(), 3_000_000);
            remove(&kubectl);

            let kubectl = script("hang", "exec sleep 30");
            let start = Instant::now();
            let timeout = Duration::from_millis(300);
            assert!(run(kubectl.to_str().unwrap(), "", &[], None, timeout)
                .unwrap_err()
                .contains("no answer"));
            assert!(start.elapsed() < Duration::from_secs(5));
            remove(&kubectl);
        }
    }
}
