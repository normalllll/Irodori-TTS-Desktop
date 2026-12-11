//! Starting the backend process and reading what it prints.

use std::io::{self, BufRead, BufReader, Read};
use std::path::Path;
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::thread;
use std::time::Duration;

pub const READY_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Debug, PartialEq, Eq)]
pub enum ReadyError {
    TimedOut,
    /// The process closed its output without announcing a port.
    Closed,
}

impl std::fmt::Display for ReadyError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::TimedOut => f.write_str("the backend did not become ready in time"),
            Self::Closed => f.write_str("the backend stopped before it was ready"),
        }
    }
}

/// The port from a `{"event":"ready","port":N}` line.
pub fn parse_ready_line(line: &str) -> Option<u16> {
    let value: serde_json::Value = serde_json::from_str(line.trim()).ok()?;
    if value.get("event")?.as_str()? != "ready" {
        return None;
    }
    u16::try_from(value.get("port")?.as_u64()?)
        .ok()
        .filter(|port| *port != 0)
}

/// Calls `handle` with every line of `stream`; bytes that are not UTF-8 are replaced.
fn for_each_line(stream: impl Read, mut handle: impl FnMut(&str)) {
    let mut reader = BufReader::new(stream);
    let mut line = Vec::new();
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) | Err(_) => return,
            Ok(_) => handle(String::from_utf8_lossy(&line).trim_end()),
        }
    }
}

/// Waits for the ready line on `output` and returns the port.
///
/// The stream is read to its end on a separate thread, so the process never blocks on a full
/// pipe; every other line goes to `log_line`.
pub fn wait_for_ready(
    output: impl Read + Send + 'static,
    timeout: Duration,
    log_line: fn(&str),
) -> Result<u16, ReadyError> {
    let (sender, receiver) = mpsc::channel();
    thread::spawn(move || {
        let mut sender = Some(sender);
        for_each_line(output, |line| {
            match sender.as_ref().and_then(|_| parse_ready_line(line)) {
                Some(port) => {
                    if let Some(sender) = sender.take() {
                        let _ = sender.send(port);
                    }
                }
                None => log_line(line),
            }
        });
    });
    receiver.recv_timeout(timeout).map_err(|error| match error {
        RecvTimeoutError::Timeout => ReadyError::TimedOut,
        RecvTimeoutError::Disconnected => ReadyError::Closed,
    })
}

/// Logs the lines of the backend's standard error.
pub fn forward_errors(stream: impl Read + Send + 'static) {
    thread::spawn(move || for_each_line(stream, |line| log::warn!(target: "backend", "{line}")));
}

/// What the backend process is started with.
pub struct Launch<'a> {
    pub python: &'a Path,
    pub dir: &'a Path,
    pub data_dir: &'a Path,
    /// Downloads and add-ons, when the app decides where they go.
    pub cache_dir: Option<&'a Path>,
    /// Shut out every other Python's settings and packages (the bundled runtime).
    pub isolated: bool,
    pub token: &'a str,
}

/// Python variables that would point the bundled runtime at another installation.
const FOREIGN_PYTHON_VARIABLES: [&str; 3] = ["PYTHONHOME", "PYTHONPATH", "PYTHONSTARTUP"];

pub fn command(launch: &Launch) -> Command {
    let mut command = Command::new(launch.python);
    if launch.isolated {
        // -I ignores the PYTHON* variables below, so their effect is asked for by option.
        command.args(["-I", "-X", "utf8", "-u"]);
        for name in FOREIGN_PYTHON_VARIABLES {
            command.env_remove(name);
        }
        // Workers do not run isolated; they inherit this.
        command.env("PYTHONNOUSERSITE", "1");
    }
    if let Some(cache) = launch.cache_dir {
        command
            .env("IRODORI_CACHE", cache)
            .env("HF_HOME", cache.join("huggingface"))
            .env("TORCH_HOME", cache.join("torch"));
    }
    command
        .args([
            "-m",
            "irodori_tts.server",
            "--host",
            "127.0.0.1",
            "--port",
            "0",
        ])
        .args(["--token", launch.token])
        .arg("--data-dir")
        .arg(launch.data_dir)
        .current_dir(launch.dir)
        // The ready line has to arrive at once, and logs in one known encoding.
        .env("PYTHONUNBUFFERED", "1")
        .env("PYTHONUTF8", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    command
}

pub fn spawn(launch: &Launch) -> io::Result<Child> {
    command(launch).spawn()
}

/// 32 random bytes as hex.
pub fn new_token() -> Result<String, getrandom::Error> {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes)?;
    Ok(bytes.iter().map(|byte| format!("{byte:02x}")).collect())
}

#[cfg(test)]
mod tests {
    use std::io::{Cursor, Write};

    use super::*;

    fn ignore(_: &str) {}

    #[test]
    fn parses_the_ready_line() {
        assert_eq!(
            parse_ready_line("{\"event\":\"ready\",\"port\":51234}\r\n"),
            Some(51234)
        );
        assert_eq!(parse_ready_line("INFO: starting"), None);
        assert_eq!(
            parse_ready_line("{\"event\":\"progress\",\"port\":1}"),
            None
        );
        assert_eq!(parse_ready_line("{\"event\":\"ready\"}"), None);
        assert_eq!(parse_ready_line("{\"event\":\"ready\",\"port\":0}"), None);
        assert_eq!(
            parse_ready_line("{\"event\":\"ready\",\"port\":70000}"),
            None
        );
    }

    #[test]
    fn finds_the_ready_line_among_other_output() {
        let output = Cursor::new(b"loading\n\xff\n{\"event\":\"ready\",\"port\":8000}\nlog\n");
        assert_eq!(
            wait_for_ready(output, Duration::from_secs(5), ignore),
            Ok(8000)
        );
    }

    #[test]
    fn reports_output_that_ends_without_a_ready_line() {
        let output = Cursor::new(b"Traceback\n");
        assert_eq!(
            wait_for_ready(output, Duration::from_secs(5), ignore),
            Err(ReadyError::Closed)
        );
    }

    #[test]
    fn times_out_while_the_output_stays_silent() {
        let (reader, mut writer) = io::pipe().expect("pipe");
        writer.write_all(b"still loading\n").expect("write");
        assert_eq!(
            wait_for_ready(reader, Duration::from_millis(50), ignore),
            Err(ReadyError::TimedOut)
        );
        drop(writer);
    }

    fn launch<'a>(cache_dir: Option<&'a Path>, isolated: bool) -> Launch<'a> {
        Launch {
            python: Path::new("python.exe"),
            dir: Path::new("backend"),
            data_dir: Path::new("data"),
            cache_dir,
            isolated,
            token: "t",
        }
    }

    fn arguments(command: &Command) -> Vec<String> {
        command
            .get_args()
            .map(|argument| argument.to_string_lossy().into_owned())
            .collect()
    }

    fn variable(command: &Command, name: &str) -> Option<Option<String>> {
        command
            .get_envs()
            .find(|(key, _)| *key == name)
            .map(|(_, value)| value.map(|value| value.to_string_lossy().into_owned()))
    }

    #[test]
    fn the_bundled_runtime_runs_isolated_with_the_installed_cache() {
        let cache = Path::new("resources");
        let command = command(&launch(Some(cache), true));
        let arguments = arguments(&command);
        assert_eq!(
            arguments[..6],
            ["-I", "-X", "utf8", "-u", "-m", "irodori_tts.server"]
        );
        assert!(arguments.ends_with(&["--data-dir".into(), "data".into()]));
        for name in FOREIGN_PYTHON_VARIABLES {
            assert_eq!(variable(&command, name), Some(None), "{name} is removed");
        }
        assert_eq!(
            variable(&command, "PYTHONNOUSERSITE"),
            Some(Some("1".into()))
        );
        let path = |relative: &str| Some(Some(cache.join(relative).to_string_lossy().into()));
        assert_eq!(
            variable(&command, "IRODORI_CACHE"),
            Some(Some("resources".into()))
        );
        assert_eq!(variable(&command, "HF_HOME"), path("huggingface"));
        assert_eq!(variable(&command, "TORCH_HOME"), path("torch"));
        assert_eq!(command.get_current_dir(), Some(Path::new("backend")));
    }

    #[test]
    fn a_checkout_runs_the_virtual_environment_as_it_is() {
        let command = command(&launch(None, false));
        assert_eq!(arguments(&command)[..2], ["-m", "irodori_tts.server"]);
        assert_eq!(variable(&command, "PYTHONHOME"), None);
        assert_eq!(variable(&command, "IRODORI_CACHE"), None);
    }

    #[test]
    fn tokens_are_random_hex() {
        let token = new_token().expect("token");
        assert_eq!(token.len(), 64);
        assert!(token.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(token, new_token().expect("token"));
    }
}
