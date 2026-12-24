mod backend;
mod crash;
mod diagnostics;
mod job;
mod paths;

use tauri::{AppHandle, Manager, WebviewWindowBuilder};
use tauri_plugin_log::{RotationStrategy, Target, TargetKind};

const MAIN_WINDOW: &str = "main";

fn focus_main_window(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else {
        return;
    };
    for result in [window.unminimize(), window.show(), window.set_focus()] {
        if let Err(error) = result {
            log::warn!("Could not focus the window: {error}");
        }
    }
}

pub fn run() {
    crash::install(paths::logs_dir());

    let log = tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::Folder {
            path: paths::logs_dir(),
            file_name: Some("app".into()),
        }))
        .target(Target::new(TargetKind::Stdout))
        .level(log::LevelFilter::Info)
        .max_file_size(5_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(3))
        .build();

    tauri::Builder::default()
        // Registered first, so a second launch exits before it touches anything else.
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            focus_main_window(app)
        }))
        .plugin(log)
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(backend::Backend::default())
        .invoke_handler(tauri::generate_handler![
            backend::backend_info,
            backend::restart_backend
        ])
        .setup(|app| {
            // The configuration cannot give the page the clipboard; without it, every "Paste" of
            // the page's own menu would ask for permission first.
            let config = &app.config().app.windows[0];
            let window = WebviewWindowBuilder::from_config(app, config)?
                .enable_clipboard_access()
                .build()?;
            diagnostics::watch_webview(&window);
            backend::start(app.handle());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("the application failed to start");
}
