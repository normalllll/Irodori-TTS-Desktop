//! Recovery of the web view when its processes fail.

use std::time::{Duration, Instant};

/// Stops a page that crashes while loading from being reloaded forever.
#[derive(Default)]
struct ReloadLimiter(Vec<Instant>);

impl ReloadLimiter {
    const LIMIT: usize = 3;
    const WINDOW: Duration = Duration::from_secs(60);

    fn allow(&mut self, now: Instant) -> bool {
        self.0
            .retain(|time| now.duration_since(*time) < Self::WINDOW);
        let allowed = self.0.len() < Self::LIMIT;
        if allowed {
            self.0.push(now);
        }
        allowed
    }
}

#[cfg(windows)]
mod webview {
    use std::path::Path;
    use std::time::Instant;

    use tauri::WebviewWindow;
    use time::OffsetDateTime;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PROCESS_FAILED_KIND,
        COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
        COREWEBVIEW2_PROCESS_FAILED_REASON, ICoreWebView2ProcessFailedEventArgs,
        ICoreWebView2ProcessFailedEventArgs2,
    };
    use webview2_com::{ProcessFailedEventHandler, take_pwstr};
    use windows::core::{Interface, PWSTR};

    use super::ReloadLimiter;
    use crate::{crash, paths};

    pub fn watch(window: &WebviewWindow) {
        let registered = window.with_webview(|webview| {
            let mut limiter = ReloadLimiter::default();
            let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
                let Some(args) = args else { return Ok(()) };
                let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
                // SAFETY: `args` is a live event object and `kind` a valid out pointer.
                unsafe { args.ProcessFailedKind(&mut kind)? };
                write_report(&paths::logs_dir(), &describe(kind, &args));

                // WebView2 restarts its other processes by itself; only the page needs help.
                let page_lost = [
                    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED,
                    COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_UNRESPONSIVE,
                    COREWEBVIEW2_PROCESS_FAILED_KIND_FRAME_RENDER_PROCESS_EXITED,
                ]
                .contains(&kind);
                if let Some(webview) = sender.filter(|_| page_lost) {
                    if limiter.allow(Instant::now()) {
                        // SAFETY: the sender of the event is a live web view.
                        unsafe { webview.Reload()? };
                    } else {
                        log::error!("The page keeps failing; it is not reloaded again");
                    }
                }
                Ok(())
            }));

            let mut token = 0;
            // SAFETY: called on the thread that owns the web view; WebView2 keeps its own
            // reference to the handler.
            let result = unsafe {
                webview
                    .controller()
                    .CoreWebView2()
                    .and_then(|core| core.add_ProcessFailed(&handler, &mut token))
            };
            if let Err(error) = result {
                log::error!("Could not watch the web view processes: {error}");
            }
        });
        if let Err(error) = registered {
            log::error!("Could not reach the web view: {error}");
        }
    }

    fn describe(
        kind: COREWEBVIEW2_PROCESS_FAILED_KIND,
        args: &ICoreWebView2ProcessFailedEventArgs,
    ) -> String {
        let mut report = format!("process failed kind: {}\n", kind.0);
        // Older WebView2 runtimes only report the kind.
        if let Ok(details) = args.cast::<ICoreWebView2ProcessFailedEventArgs2>() {
            let mut reason = COREWEBVIEW2_PROCESS_FAILED_REASON::default();
            let mut exit_code = 0;
            let mut description = PWSTR::null();
            // SAFETY: valid out pointers; the returned string is freed by `take_pwstr`.
            unsafe {
                if details.Reason(&mut reason).is_ok() {
                    report += &format!("reason: {}\n", reason.0);
                }
                if details.ExitCode(&mut exit_code).is_ok() {
                    report += &format!("exit code: {exit_code:#x}\n");
                }
                if details.ProcessDescription(&mut description).is_ok() {
                    report += &format!("process: {}\n", take_pwstr(description));
                }
            }
        }
        report
    }

    fn write_report(logs: &Path, report: &str) {
        log::error!("Web view {}", report.trim_end().replace('\n', ", "));
        let stamp = crash::timestamp(OffsetDateTime::now_utc());
        let path = logs.join(format!("webview-crash-{stamp}.log"));
        if let Err(error) =
            std::fs::create_dir_all(logs).and_then(|()| std::fs::write(&path, report))
        {
            log::error!("Could not write {}: {error}", path.display());
        }
    }
}

#[cfg(windows)]
pub use webview::watch as watch_webview;

#[cfg(not(windows))]
pub fn watch_webview(_window: &tauri::WebviewWindow) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reloads_are_limited_within_a_minute() {
        let mut limiter = ReloadLimiter::default();
        let start = Instant::now();
        assert!((0..3).all(|_| limiter.allow(start)));
        assert!(!limiter.allow(start));
        assert!(limiter.allow(start + ReloadLimiter::WINDOW));
    }
}
