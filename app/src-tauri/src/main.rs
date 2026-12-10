// No console window beside the application in release builds.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    irodori_tts_desktop_lib::run()
}
