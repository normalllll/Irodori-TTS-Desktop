//! The backend the frontend talks to: either one named by the environment, or a Python process
//! this application starts and owns.

mod process;

use std::process::Child;
use std::sync::{Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::{job, paths};

#[derive(Clone, Copy, Default, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Phase {
    #[default]
    Starting,
    Ready,
    Exited,
}

#[derive(Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendInfo {
    base_url: String,
    token: String,
    state: Phase,
}

#[derive(Clone, Serialize)]
struct Exited {
    code: Option<i32>,
}

#[derive(Default)]
struct Inner {
    info: BackendInfo,
    /// Counts starts, so a replaced process cannot change the state of its successor.
    generation: u64,
    /// Dropping it kills the running process.
    job: Option<job::Job>,
}

#[derive(Default)]
pub struct Backend(Mutex<Inner>);

impl Backend {
    fn lock(&self) -> MutexGuard<'_, Inner> {
        self.0.lock().unwrap_or_else(|error| error.into_inner())
    }
}

/// The address and token of a backend that runs on its own, for development.
fn external() -> Option<BackendInfo> {
    let read = |name| std::env::var(name).ok().filter(|value| !value.is_empty());
    Some(BackendInfo {
        base_url: read("IRODORI_BACKEND_URL")?,
        token: read("IRODORI_BACKEND_TOKEN")?,
        state: Phase::Ready,
    })
}

/// Starts the backend, replacing the one that is running.
pub fn start(app: &AppHandle) {
    let backend = app.state::<Backend>();
    if let Some(info) = external() {
        backend.lock().info = info;
        emit_ready(app);
        return;
    }
    let generation = {
        let mut inner = backend.lock();
        inner.generation += 1;
        inner.job = None;
        inner.info = BackendInfo::default();
        inner.generation
    };
    let app = app.clone();
    thread::spawn(move || run(&app, generation));
}

fn log_output(line: &str) {
    log::info!(target: "backend", "{line}");
}

/// Owns one backend process from its start to its exit.
fn run(app: &AppHandle, generation: u64) {
    let code = match launch(app, generation) {
        Ok(mut child) => child.wait().ok().and_then(|status| status.code()),
        Err(error) => {
            log::error!("Backend start failed: {}", error.message);
            error.code
        }
    };

    let backend = app.state::<Backend>();
    {
        let mut inner = backend.lock();
        if inner.generation != generation {
            return;
        }
        inner.job = None;
        inner.info = BackendInfo {
            state: Phase::Exited,
            ..Default::default()
        };
    }
    log::warn!("Backend exited with code {code:?}");
    if let Err(error) = app.emit("backend-exited", Exited { code }) {
        log::error!("Could not announce the backend exit: {error}");
    }
}

struct LaunchError {
    message: String,
    code: Option<i32>,
}

impl<E: std::fmt::Display> From<E> for LaunchError {
    fn from(error: E) -> Self {
        Self {
            message: error.to_string(),
            code: None,
        }
    }
}

/// The output of a failing process closes a moment before the process is gone.
fn exit_code_within(child: &mut Child, patience: Duration) -> Option<i32> {
    let deadline = Instant::now() + patience;
    loop {
        match child.try_wait() {
            Ok(Some(status)) => return status.code(),
            Ok(None) if Instant::now() < deadline => thread::sleep(Duration::from_millis(50)),
            _ => return None,
        }
    }
}

/// Stops a process that cannot be used and keeps its exit code, if it had already ended.
fn abandon(mut child: Child, message: impl std::fmt::Display) -> LaunchError {
    let own_code = exit_code_within(&mut child, Duration::from_secs(2));
    let _ = child.kill();
    let _ = child.wait();
    LaunchError {
        message: message.to_string(),
        code: own_code,
    }
}

/// Spawns the process and waits until it is ready.
fn launch(app: &AppHandle, generation: u64) -> Result<Child, LaunchError> {
    let layout = paths::Layout::current();
    let python = layout.python();
    let data_dir = layout.data_dir();
    let cache_dir = layout.cache_dir();
    std::fs::create_dir_all(&data_dir)?;
    let token = process::new_token()?;
    log::info!("Starting the backend with {}", python.display());

    let mut child = process::spawn(&process::Launch {
        python: &python,
        dir: &layout.backend_dir(),
        data_dir: &data_dir,
        cache_dir: cache_dir.as_deref(),
        isolated: layout.is_installed(),
        token: &token,
    })?;
    let job = match job::contain(&child) {
        Ok(job) => job,
        Err(error) => return Err(abandon(child, error)),
    };
    {
        let backend = app.state::<Backend>();
        let mut inner = backend.lock();
        if inner.generation != generation {
            return Err(abandon(child, "replaced by a newer start"));
        }
        inner.job = Some(job);
    }

    if let Some(stderr) = child.stderr.take() {
        process::forward_errors(stderr);
    }
    let Some(stdout) = child.stdout.take() else {
        return Err(abandon(child, "no standard output"));
    };
    let port = match process::wait_for_ready(stdout, process::READY_TIMEOUT, log_output) {
        Ok(port) => port,
        Err(error) => return Err(abandon(child, error)),
    };

    {
        let backend = app.state::<Backend>();
        let mut inner = backend.lock();
        if inner.generation != generation {
            return Err(abandon(child, "replaced by a newer start"));
        }
        inner.info = BackendInfo {
            base_url: format!("http://127.0.0.1:{port}"),
            token,
            state: Phase::Ready,
        };
    }
    log::info!("Backend ready on port {port}");
    emit_ready(app);
    Ok(child)
}

fn emit_ready(app: &AppHandle) {
    let info = app.state::<Backend>().lock().info.clone();
    if let Err(error) = app.emit("backend-ready", info) {
        log::error!("Could not announce the backend: {error}");
    }
}

#[tauri::command]
pub fn backend_info(backend: State<'_, Backend>) -> BackendInfo {
    backend.lock().info.clone()
}

#[tauri::command]
pub fn restart_backend(app: AppHandle) {
    start(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn info_is_serialized_as_the_frontend_reads_it() {
        let info = BackendInfo {
            base_url: "http://127.0.0.1:1".into(),
            token: "t".into(),
            state: Phase::Ready,
        };
        assert_eq!(
            serde_json::to_value(info).expect("json"),
            serde_json::json!({"baseUrl": "http://127.0.0.1:1", "token": "t", "state": "ready"})
        );
    }
}
