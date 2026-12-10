//! Where the application finds the backend and keeps its data.
//!
//! Debug builds run against the repository; release builds expect everything beside the executable.

use std::path::PathBuf;

/// The directory that holds `backend/` and `app/`.
#[cfg(debug_assertions)]
fn root_dir() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .ancestors()
        .nth(2)
        .expect("the manifest directory is two levels below the repository")
        .to_path_buf()
}

#[cfg(not(debug_assertions))]
fn root_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|path| path.parent().map(PathBuf::from))
        .unwrap_or_default()
}

fn from_env(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

/// The working directory of the backend process.
pub fn backend_dir() -> PathBuf {
    from_env("IRODORI_BACKEND_DIR").unwrap_or_else(|| root_dir().join("backend"))
}

/// The Python interpreter that runs the backend.
pub fn python() -> PathBuf {
    from_env("IRODORI_PYTHON").unwrap_or_else(|| {
        if cfg!(debug_assertions) {
            root_dir().join("backend/.venv/Scripts/python.exe")
        } else {
            root_dir().join("python/python.exe")
        }
    })
}

pub fn data_dir() -> PathBuf {
    if cfg!(debug_assertions) {
        root_dir().join("backend/data")
    } else {
        root_dir().join("data")
    }
}

pub fn logs_dir() -> PathBuf {
    data_dir().join("logs")
}
