#[cfg(target_os = "macos")]
#[path = "src/recorder/build.rs"]
mod recorder_build;

fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        recorder_build::compile();
    }
    tauri_build::build()
}
