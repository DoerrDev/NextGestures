#[cfg(target_os = "macos")]
#[path = "src/recorder/build.rs"]
mod recorder_build;

fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        recorder_build::compile();
        println!("cargo:rerun-if-changed=src/diagnostics.m");
        cc::Build::new()
            .file("src/diagnostics.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("ng_diagnostics");
        println!("cargo:rerun-if-changed=src/notify.m");
        cc::Build::new()
            .file("src/notify.m")
            .flag("-fobjc-arc")
            .flag("-fblocks")
            .compile("ng_notify");
        println!("cargo:rustc-link-lib=framework=UserNotifications");
        println!("cargo:rerun-if-changed=src/ocr.m");
        cc::Build::new().file("src/ocr.m").flag("-fobjc-arc").compile("ng_ocr");
        println!("cargo:rustc-link-lib=framework=Vision");
    }
    tauri_build::build()
}
