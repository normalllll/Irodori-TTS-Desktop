//! Where the application finds the backend and keeps its data.
//!
//! Debug builds run against the repository. Release builds run from the installed folder: the
//! installer puts what `backend/scripts/build_desktop.py` stages beside the executable
//! (`python/`, `backend/`, `runtime/`, `resources/`), and the user's data goes to `data/` there.

use std::path::{Path, PathBuf};

pub struct Layout {
    root: PathBuf,
    installed: bool,
}

impl Layout {
    /// The layout this build runs in.
    pub fn current() -> Self {
        if cfg!(debug_assertions) {
            Self::checkout(
                Path::new(env!("CARGO_MANIFEST_DIR"))
                    .ancestors()
                    .nth(2)
                    .expect("the manifest directory is two levels below the repository"),
            )
        } else {
            Self::installed(
                &std::env::current_exe()
                    .ok()
                    .and_then(|path| path.parent().map(PathBuf::from))
                    .unwrap_or_default(),
            )
        }
    }

    /// A source checkout: `root` holds `backend/` and `app/`.
    pub fn checkout(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
            installed: false,
        }
    }

    /// An installed copy: `root` is the folder of the executable.
    pub fn installed(root: &Path) -> Self {
        Self {
            root: root.to_path_buf(),
            installed: true,
        }
    }

    /// Whether the backend runs on the bundled Python, which must not see another Python's
    /// settings or packages.
    pub fn is_installed(&self) -> bool {
        self.installed
    }

    /// The working directory of the backend process.
    pub fn backend_dir(&self) -> PathBuf {
        from_env("IRODORI_BACKEND_DIR").unwrap_or_else(|| self.root.join("backend"))
    }

    /// The Python interpreter that runs the backend.
    pub fn python(&self) -> PathBuf {
        from_env("IRODORI_PYTHON").unwrap_or_else(|| {
            if self.installed {
                self.root.join("python").join("python.exe")
            } else {
                self.root.join("backend/.venv/Scripts/python.exe")
            }
        })
    }

    pub fn data_dir(&self) -> PathBuf {
        if self.installed {
            self.root.join("data")
        } else {
            self.root.join("backend/data")
        }
    }

    /// Downloaded models and the speech recognition add-ons. A checkout leaves the choice to
    /// the backend (its `.cache`).
    pub fn cache_dir(&self) -> Option<PathBuf> {
        self.installed.then(|| self.root.join("resources"))
    }
}

fn from_env(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

pub fn logs_dir() -> PathBuf {
    Layout::current().data_dir().join("logs")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_installed_copy_keeps_everything_beside_the_executable() {
        let root = Path::new(r"C:\Apps\Irodori TTS Desktop");
        let layout = Layout::installed(root);
        assert!(layout.is_installed());
        if from_env("IRODORI_PYTHON").is_none() {
            assert_eq!(layout.python(), root.join("python").join("python.exe"));
        }
        if from_env("IRODORI_BACKEND_DIR").is_none() {
            assert_eq!(layout.backend_dir(), root.join("backend"));
        }
        assert_eq!(layout.data_dir(), root.join("data"));
        assert_eq!(layout.cache_dir(), Some(root.join("resources")));
    }

    #[test]
    fn a_checkout_runs_the_backend_from_its_virtual_environment() {
        let root = Path::new(r"C:\repo");
        let layout = Layout::checkout(root);
        assert!(!layout.is_installed());
        if from_env("IRODORI_PYTHON").is_none() {
            assert_eq!(
                layout.python(),
                root.join("backend/.venv/Scripts/python.exe")
            );
        }
        assert_eq!(layout.data_dir(), root.join("backend/data"));
        assert_eq!(layout.cache_dir(), None);
    }

    #[test]
    fn this_build_finds_its_checkout() {
        let layout = Layout::current();
        assert!(!layout.is_installed(), "tests run as debug builds");
        assert!(layout.root.join("backend/irodori_tts/server").is_dir());
    }
}
