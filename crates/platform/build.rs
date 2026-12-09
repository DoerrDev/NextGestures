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
        link_clang_rt();
    }
}

/// `@available` in the Objective-C sources lowers to `___isPlatformVersionAtLeast`, which lives in
/// clang's compiler-rt. rustc links with `-nodefaultlibs`, so release builds fail with an undefined
/// symbol unless the runtime is linked explicitly.
#[cfg(target_os = "macos")]
fn link_clang_rt() {
    let output = std::process::Command::new("xcrun")
        .args(["clang", "--print-resource-dir"])
        .output()
        .expect("xcrun clang --print-resource-dir");
    assert!(output.status.success(), "xcrun clang --print-resource-dir failed");
    let dir = String::from_utf8(output.stdout).expect("utf8 resource dir");
    println!("cargo:rustc-link-search=native={}/lib/darwin", dir.trim());
    println!("cargo:rustc-link-lib=static=clang_rt.osx");
}
