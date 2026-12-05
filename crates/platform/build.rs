fn main() {
    #[cfg(target_os = "macos")]
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        println!("cargo:rerun-if-changed=src/capture/mac.m");
        cc::Build::new()
            .file("src/capture/mac.m")
            .flag("-fobjc-arc")
            .flag("-mmacosx-version-min=12.0")
            .compile("ng_capture");
        println!("cargo:rustc-link-lib=framework=CoreGraphics");
    }
}
