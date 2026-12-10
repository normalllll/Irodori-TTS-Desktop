//! Records of panics and native crashes, written by the application itself.

use std::backtrace::Backtrace;
use std::path::{Path, PathBuf};

use time::OffsetDateTime;
use time::macros::format_description;

/// A time that sorts by age and can be part of a file name.
pub fn timestamp(time: OffsetDateTime) -> String {
    let format =
        format_description!("[year][month][day]-[hour][minute][second]-[subsecond digits:3]");
    time.format(format).unwrap_or_default()
}

fn dump_path(logs: &Path, stamp: &str) -> PathBuf {
    logs.join("dumps").join(format!("app-{stamp}.dmp"))
}

fn panic_log_path(logs: &Path, stamp: &str) -> PathBuf {
    logs.join(format!("panic-{stamp}.log"))
}

/// Records panics under `logs`, and writes a minidump there when native code crashes.
pub fn install(logs: PathBuf) {
    #[cfg(windows)]
    minidump::install(logs.clone());

    let default_hook = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let report = format!("{info}\n\n{}", Backtrace::force_capture());
        let path = panic_log_path(&logs, &timestamp(OffsetDateTime::now_utc()));
        if let Err(error) =
            std::fs::create_dir_all(&logs).and_then(|()| std::fs::write(&path, report))
        {
            eprintln!("Could not write {}: {error}", path.display());
        }
        default_hook(info);
    }));
}

#[cfg(windows)]
mod minidump {
    use std::ffi::c_void;
    use std::fs::File;
    use std::io;
    use std::os::windows::io::AsRawHandle;
    use std::path::{Path, PathBuf};
    use std::sync::OnceLock;

    use time::OffsetDateTime;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::Diagnostics::Debug::{
        EXCEPTION_POINTERS, MINIDUMP_EXCEPTION_INFORMATION, MiniDumpNormal, MiniDumpWithThreadInfo,
        MiniDumpWithUnloadedModules, MiniDumpWriteDump, SetUnhandledExceptionFilter,
    };
    use windows::Win32::System::Threading::{
        CreateThread, GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId, INFINITE,
        THREAD_CREATION_FLAGS, WaitForSingleObject,
    };

    static LOGS: OnceLock<PathBuf> = OnceLock::new();

    /// Lets the system's own crash handling continue after the dump is written.
    const EXCEPTION_CONTINUE_SEARCH: i32 = 0;

    /// The failing thread and its exception.
    pub struct Crash {
        exception: *const EXCEPTION_POINTERS,
        thread_id: u32,
    }

    pub fn install(logs: PathBuf) {
        if LOGS.set(logs).is_ok() {
            // SAFETY: the filter is a function of this program, so it is always callable.
            unsafe { SetUnhandledExceptionFilter(Some(filter)) };
        }
    }

    unsafe extern "system" fn filter(exception: *const EXCEPTION_POINTERS) -> i32 {
        // SAFETY: `crash` stays alive until the writing thread has ended.
        unsafe {
            let crash = Crash {
                exception,
                thread_id: GetCurrentThreadId(),
            };
            // A thread of its own: the failing one may have no stack left.
            let thread = CreateThread(
                None,
                0,
                Some(write_for),
                Some((&raw const crash).cast()),
                THREAD_CREATION_FLAGS(0),
                None,
            );
            if let Ok(thread) = thread {
                WaitForSingleObject(thread, INFINITE);
                let _ = CloseHandle(thread);
            }
        }
        EXCEPTION_CONTINUE_SEARCH
    }

    unsafe extern "system" fn write_for(parameter: *mut c_void) -> u32 {
        // SAFETY: `filter` passes a `Crash` and waits for this thread.
        let crash = unsafe { &*parameter.cast_const().cast::<Crash>() };
        if let Some(logs) = LOGS.get() {
            let stamp = super::timestamp(OffsetDateTime::now_utc());
            let _ = write(&super::dump_path(logs, &stamp), Some(crash));
        }
        0
    }

    /// Writes a minidump of this process to `path`.
    pub fn write(path: &Path, crash: Option<&Crash>) -> io::Result<()> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        let file = File::create(path)?;
        let exception = crash.map(|crash| MINIDUMP_EXCEPTION_INFORMATION {
            ThreadId: crash.thread_id,
            ExceptionPointers: crash.exception.cast_mut(),
            ClientPointers: false.into(),
        });
        // SAFETY: the file stays open and `exception` alive for the duration of the call.
        unsafe {
            MiniDumpWriteDump(
                GetCurrentProcess(),
                GetCurrentProcessId(),
                HANDLE(file.as_raw_handle()),
                MiniDumpNormal | MiniDumpWithThreadInfo | MiniDumpWithUnloadedModules,
                exception.as_ref().map(|exception| &raw const *exception),
                None,
                None,
            )
        }
        .map_err(io::Error::other)
    }
}

#[cfg(test)]
mod tests {
    use time::macros::datetime;

    use super::*;

    #[test]
    fn names_crash_files_by_time() {
        let stamp = timestamp(datetime!(2026-01-02 03:04:05.006 UTC));
        assert_eq!(stamp, "20260102-030405-006");

        let logs = Path::new("data/logs");
        assert_eq!(
            dump_path(logs, &stamp),
            logs.join("dumps").join("app-20260102-030405-006.dmp")
        );
        assert_eq!(
            panic_log_path(logs, &stamp),
            logs.join("panic-20260102-030405-006.log")
        );
    }

    #[cfg(windows)]
    #[test]
    fn writes_a_minidump_of_the_running_process() {
        let folder = std::env::temp_dir().join(format!("irodori-dump-{}", std::process::id()));
        let path = dump_path(&folder, "test");

        minidump::write(&path, None).expect("the dump is written");

        let dump = std::fs::read(&path).expect("the dump exists");
        assert!(dump.starts_with(b"MDMP"));
        std::fs::remove_dir_all(&folder).expect("the temporary folder is removed");
    }
}
