//! Lists pods and reads the logs of their containers, once or for as long as the page wants new lines.

use std::collections::HashMap;
use std::io::Read;
use std::process::Child;
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::State;

use crate::kube::{problem, read_all, reading, run, start, TIMEOUT};

/// The running `kubectl logs --follow`, by the number the page gave them.
#[derive(Default)]
pub struct Follows(Mutex<HashMap<u32, Arc<Mutex<Child>>>>);

impl Follows {
    /// They would go on without the app.
    pub fn stop_all(&self) {
        for (_, child) in self.0.lock().unwrap().drain() {
            let _ = child.lock().unwrap().kill();
        }
    }
}

#[derive(serde::Deserialize)]
pub struct LogRequest {
    context: String,
    namespace: String,
    target: Target,
    /// At most this many lines, counted from the end.
    tail: u32,
    /// RFC 3339. The server ignores fractions of a second.
    since: Option<String>,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "lowercase")]
enum Target {
    Pod {
        name: String,
        container: String,
        /// The run before the last restart.
        previous: bool,
    },
    /// All containers of the pods with these labels.
    Selector(String),
}

/// Names, states and containers. The rest of a pod, such as its environment, is not passed on.
#[tauri::command(async)]
pub fn kube_pods(
    kubectl: String,
    kubeconfig: String,
    context: String,
    namespace: String,
    selector: Option<String>,
) -> Result<Vec<Value>, String> {
    let mut args = reading(&context, Some(&namespace), "pods", "--output=json");
    args.extend(selector.map(|selector| format!("--selector={selector}")));
    let pods = run(&kubectl, &kubeconfig, &args, None, TIMEOUT)?;
    let pods: Value = serde_json::from_str(&pods).map_err(|error| error.to_string())?;
    Ok(list(&pods["items"]).map(pod).collect())
}

#[tauri::command(async)]
pub fn kube_deployments(
    kubectl: String,
    kubeconfig: String,
    context: String,
    namespace: String,
) -> Result<Vec<Value>, String> {
    let args = reading(
        &context,
        Some(&namespace),
        "deployments.apps",
        "--output=json",
    );
    let deployments = run(&kubectl, &kubeconfig, &args, None, TIMEOUT)?;
    let deployments: Value =
        serde_json::from_str(&deployments).map_err(|error| error.to_string())?;
    Ok(list(&deployments["items"]).map(deployment).collect())
}

/// The lines with their times in front.
#[tauri::command(async)]
pub fn kube_log(
    kubectl: String,
    kubeconfig: String,
    request: LogRequest,
) -> Result<String, String> {
    let mut args = log_args(&request);
    args.push("--request-timeout=80s".into());
    run(&kubectl, &kubeconfig, &args, None, TIMEOUT)
}

/// Sends `{text}` with complete lines as they come, and `{end}` with a problem or null when kubectl ends.
#[tauri::command(async)]
pub fn kube_follow(
    follows: State<Follows>,
    kubectl: String,
    kubeconfig: String,
    request: LogRequest,
    id: u32,
    channel: Channel<Value>,
) -> Result<(), String> {
    let mut args = log_args(&request);
    args.push("--follow".into());
    let (_, mut child) = start(&kubectl, &kubeconfig, &args, false)?;
    let stdout = child.stdout.take().unwrap();
    let stderr = read_all(child.stderr.take().unwrap());
    let child = Arc::new(Mutex::new(child));
    follows.0.lock().unwrap().insert(id, child.clone());
    thread::spawn(move || {
        send_lines(stdout, |text| channel.send(json!({ "text": text })).is_ok());
        // Not while holding the lock, which stopping needs as well.
        let status = loop {
            let status = child.lock().unwrap().try_wait();
            match status {
                Ok(None) => thread::sleep(Duration::from_millis(20)),
                other => break other,
            }
        };
        let stderr = stderr.join().unwrap_or_default();
        let end = match status {
            Ok(Some(status)) if status.success() => None,
            Err(error) => Some(error.to_string()),
            _ => Some(problem(&String::from_utf8_lossy(&stderr))),
        };
        let _ = channel.send(json!({ "end": end }));
    });
    Ok(())
}

#[tauri::command(async)]
pub fn kube_unfollow(follows: State<Follows>, id: u32) {
    if let Some(child) = follows.0.lock().unwrap().remove(&id) {
        let _ = child.lock().unwrap().kill();
    }
}

fn log_args(request: &LogRequest) -> Vec<String> {
    let mut args = vec![
        "logs".into(),
        format!("--context={}", request.context),
        format!("--namespace={}", request.namespace),
        format!("--tail={}", request.tail),
        "--timestamps".into(),
    ];
    match &request.target {
        Target::Pod {
            name,
            container,
            previous,
        } => {
            // The prefix keeps a name from being taken for an option.
            args.push(format!("pod/{name}"));
            args.push(format!("--container={container}"));
            args.extend(previous.then(|| "--previous".into()));
        }
        Target::Selector(selector) => args.extend([
            format!("--selector={selector}"),
            "--all-containers".into(),
            "--prefix".into(),
            "--max-log-requests=100".into(),
            // One container that does not run yet must not end the others.
            "--ignore-errors".into(),
        ]),
    }
    args.extend(
        request
            .since
            .as_ref()
            .map(|time| format!("--since-time={time}")),
    );
    args
}

/// Passes on complete lines, so that neither a line nor a character is cut. Stops when `send` returns false.
fn send_lines(mut pipe: impl Read, send: impl Fn(String) -> bool) {
    let mut pending = Vec::new();
    let mut buffer = vec![0; 64 * 1024];
    loop {
        let count = pipe.read(&mut buffer).unwrap_or(0);
        pending.extend_from_slice(&buffer[..count]);
        let end = if count == 0 {
            pending.len()
        } else {
            let start = pending.len() - count;
            let last = pending[start..].iter().rposition(|byte| *byte == b'\n');
            last.map_or(0, |at| start + at + 1)
        };
        if end > 0 {
            let lines: Vec<u8> = pending.drain(..end).collect();
            if !send(String::from_utf8_lossy(&lines).into_owned()) {
                return;
            }
        }
        if count == 0 {
            return;
        }
    }
}

fn list(value: &Value) -> std::slice::Iter<'_, Value> {
    value.as_array().map_or(&[][..], |list| list).iter()
}

fn pod(pod: &Value) -> Value {
    let status = &pod["status"];
    let statuses =
        || list(&status["initContainerStatuses"]).chain(list(&status["containerStatuses"]));
    let state_of = |name: &Value| statuses().find(|state| state["name"] == *name);
    let containers = |key: &str, init: bool| -> Vec<Value> {
        let describe = |container: &Value| {
            let state = state_of(&container["name"]);
            json!({
                "name": container["name"],
                "init": init,
                "restarts": state.map_or(0, |s| s["restartCount"].as_u64().unwrap_or(0)),
                "previous": state.is_some_and(|s| !s["lastState"]["terminated"].is_null()),
                "started": state.map(|s| &s["state"]["running"]["startedAt"]),
            })
        };
        list(&pod["spec"][key]).map(describe).collect()
    };
    // What keeps a container from running says more than the phase, such as CrashLoopBackOff.
    let waiting = statuses().find_map(|state| state["state"]["waiting"]["reason"].as_str());
    let state = if pod["metadata"]["deletionTimestamp"].is_string() {
        "Terminating"
    } else {
        waiting.or(status["phase"].as_str()).unwrap_or("Unknown")
    };
    let all = [
        containers("containers", false),
        containers("initContainers", true),
    ]
    .concat();
    json!({
        "name": pod["metadata"]["name"],
        "state": state,
        "containers": all,
    })
}

fn deployment(deployment: &Value) -> Value {
    let template = &deployment["spec"]["template"]["spec"];
    json!({
        "name": deployment["metadata"]["name"],
        "ready": deployment["status"]["readyReplicas"].as_u64().unwrap_or(0),
        "wanted": deployment["spec"]["replicas"].as_u64().unwrap_or(1),
        "selector": selector(&deployment["spec"]["selector"]),
        "containers": list(&template["containers"]).len() + list(&template["initContainers"]).len(),
    })
}

/// In the form that kubectl takes.
fn selector(selector: &Value) -> String {
    let text = |value: &Value| value.as_str().unwrap_or_default().to_string();
    let labels = selector["matchLabels"].as_object();
    let labels = labels.into_iter().flatten();
    let labels = labels.map(|(key, value)| format!("{key}={}", text(value)));
    let expressions = list(&selector["matchExpressions"]).map(|expression| {
        let key = text(&expression["key"]);
        let values: Vec<String> = list(&expression["values"]).map(text).collect();
        match expression["operator"].as_str() {
            Some("In") => format!("{key} in ({})", values.join(",")),
            Some("NotIn") => format!("{key} notin ({})", values.join(",")),
            Some("DoesNotExist") => format!("!{key}"),
            _ => key,
        }
    });
    labels.chain(expressions).collect::<Vec<_>>().join(",")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    #[test]
    fn describes_a_pod_without_its_environment() {
        let raw = json!({
            "metadata": {"name": "shop-1"},
            "spec": {
                "initContainers": [{"name": "migrate"}],
                "containers": [{"name": "app", "env": [{"name": "PASSWORD", "value": "x"}]}, {"name": "proxy"}]
            },
            "status": {"phase": "Running", "containerStatuses": [
                {"name": "app", "restartCount": 3, "lastState": {"terminated": {"exitCode": 1}},
                 "state": {"waiting": {"reason": "CrashLoopBackOff"}}},
                {"name": "proxy", "restartCount": 0, "lastState": {}, "state": {"running": {"startedAt": "t"}}}
            ]}
        });
        let container = |name: &str, init, restarts, previous, started: Option<&str>| json!({"name": name, "init": init, "restarts": restarts, "previous": previous, "started": started});
        let expected = json!({"name": "shop-1", "state": "CrashLoopBackOff", "containers": [
            container("app", false, 3, true, None), container("proxy", false, 0, false, Some("t")), container("migrate", true, 0, false, None)
        ]});
        assert_eq!(pod(&raw), expected);
        assert_eq!(
            pod(&json!({"metadata": {"name": "x"}, "spec": {}}))["state"],
            "Unknown"
        );
    }

    #[test]
    fn asks_for_exactly_the_wanted_lines() {
        let request = |previous, since: Option<&str>| LogRequest {
            context: "c".into(),
            namespace: "n".into(),
            target: Target::Pod {
                name: "--follow".into(),
                container: "app".into(),
                previous,
            },
            tail: 10,
            since: since.map(Into::into),
        };
        let args = log_args(&request(true, None));
        assert!(args.contains(&"pod/--follow".into()));
        assert!(args.contains(&"--previous".into()) && args.contains(&"--tail=10".into()));
        let args = log_args(&request(false, Some("2026-12-16T10:00:00Z")));
        assert!(!args.contains(&"--previous".into()));
        assert_eq!(args.last().unwrap(), "--since-time=2026-12-16T10:00:00Z");
    }

    #[test]
    fn reads_what_the_page_asks_for() {
        let request = json!({"context": "c", "namespace": "n", "tail": 5, "since": null, "target": {"selector": "app=shop"}});
        let args = log_args(&serde_json::from_value(request).unwrap());
        assert!(args.contains(&"--selector=app=shop".into()) && args.contains(&"--prefix".into()));
        let pod = json!({"pod": {"name": "a", "container": "b", "previous": false}});
        assert!(serde_json::from_value::<Target>(pod).is_ok());
    }

    #[test]
    fn describes_a_deployment() {
        let raw = json!({
            "metadata": {"name": "shop"},
            "spec": {"replicas": 3, "selector": {
                "matchLabels": {"app": "shop", "tier": "web"},
                "matchExpressions": [
                    {"key": "env", "operator": "In", "values": ["a", "b"]},
                    {"key": "x", "operator": "Exists"}, {"key": "y", "operator": "DoesNotExist"},
                    {"key": "z", "operator": "NotIn", "values": ["c"]}
                ]},
                "template": {"spec": {"containers": [{"name": "app"}, {"name": "proxy"}]}}
            },
            "status": {"readyReplicas": 2}
        });
        let expected = json!({"name": "shop", "ready": 2, "wanted": 3, "containers": 2,
            "selector": "app=shop,tier=web,env in (a,b),x,!y,z notin (c)"});
        assert_eq!(deployment(&raw), expected);
    }

    /// Hands out the pieces one by one, as a pipe does.
    struct Pieces(Vec<&'static [u8]>);
    impl Read for Pieces {
        fn read(&mut self, buffer: &mut [u8]) -> std::io::Result<usize> {
            if self.0.is_empty() {
                return Ok(0);
            }
            let piece = self.0.remove(0);
            buffer[..piece.len()].copy_from_slice(piece);
            Ok(piece.len())
        }
    }

    #[test]
    fn sends_only_complete_lines() {
        let sent = RefCell::new(vec![]);
        let pieces = Pieces(vec![b"a\nb", b"\xc3", b"\xa4\nc\nd", b"e"]);
        send_lines(pieces, |text| {
            sent.borrow_mut().push(text);
            true
        });
        assert_eq!(*sent.borrow(), ["a\n", "b\u{e4}\nc\n", "de"]);
    }
}
