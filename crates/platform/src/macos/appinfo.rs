//! 应用身份与图标：窗口/黑名单/应用列表共用。
//! 身份约定：profile 的 "exe" 在 macOS 上是 bundle identifier（如 `com.google.Chrome`），
//! 无 bundle 的进程回落到可执行文件名（小写）。比较一律忽略大小写。

use std::collections::HashMap;
use std::sync::{Mutex, OnceLock};

use objc2::rc::Retained;
use objc2_app_kit::{NSImage, NSRunningApplication, NSWorkspace};
use objc2_core_foundation::{CGPoint, CGRect, CGSize};
use objc2_core_graphics::{
    CGColorSpace, CGContext, CGImageAlphaInfo, CGInterpolationQuality,
};
use objc2_foundation::{NSRect, NSString};

pub struct AppIdent {
    /// bundle id，或回落的可执行文件名
    pub id: String,
    /// 本地化显示名
    pub name: String,
    /// .app 目录或可执行文件路径
    pub path: String,
}

/// bundle id 优先，其次可执行文件名（小写）；都没有返回空串
pub fn identity(bundle_id: Option<&str>, exec_name: Option<&str>) -> String {
    match bundle_id.map(str::trim).filter(|s| !s.is_empty()) {
        Some(b) => b.to_owned(),
        None => exec_name.map(|s| s.trim().to_ascii_lowercase()).unwrap_or_default(),
    }
}

fn file_name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or_default()
}

fn running_app(pid: i32) -> Option<Retained<NSRunningApplication>> {
    NSRunningApplication::runningApplicationWithProcessIdentifier(pid)
}

pub fn ident_of_app(app: &NSRunningApplication) -> AppIdent {
    let bundle = app.bundleIdentifier().map(|s| s.to_string());
    let exec_path = app.executableURL().and_then(|u| u.path()).map(|s| s.to_string());
    let bundle_path = app.bundleURL().and_then(|u| u.path()).map(|s| s.to_string());
    let exec_name = exec_path.as_deref().map(file_name);
    let id = identity(bundle.as_deref(), exec_name);
    let name = app
        .localizedName()
        .map(|s| s.to_string())
        .filter(|s| !s.is_empty())
        .or_else(|| exec_name.map(str::to_owned))
        .unwrap_or_default();
    let path = bundle_path.or(exec_path).unwrap_or_default();
    AppIdent { id, name, path }
}

pub fn ident_of_pid(pid: i32) -> Option<AppIdent> {
    if pid <= 0 {
        return None;
    }
    if let Some(app) = running_app(pid) {
        let ident = ident_of_app(&app);
        if !ident.id.is_empty() {
            return Some(ident);
        }
    }
    // NSRunningApplication 查不到的后台进程：用 proc_pidpath 取可执行文件名
    let path = proc_path(pid)?;
    let id = identity(None, Some(file_name(&path)));
    Some(AppIdent { name: file_name(&path).to_owned(), id, path })
}

fn proc_path(pid: i32) -> Option<String> {
    unsafe extern "C" {
        fn proc_pidpath(pid: i32, buf: *mut u8, size: u32) -> i32;
    }
    let mut buf = [0u8; 4096];
    let n = unsafe { proc_pidpath(pid, buf.as_mut_ptr(), buf.len() as u32) };
    (n > 0).then(|| String::from_utf8_lossy(&buf[..n as usize]).into_owned())
}

pub fn frontmost() -> Option<Retained<NSRunningApplication>> {
    NSWorkspace::sharedWorkspace().frontmostApplication()
}

const ICON_PX: usize = 48;

/// NSImage → 48x48 PNG data URL
pub fn icon_data_url(image: &NSImage) -> Option<String> {
    let mut rect: NSRect = CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(ICON_PX as f64, ICON_PX as f64));
    let cg = unsafe { image.CGImageForProposedRect_context_hints(&mut rect, None, None) }?;
    let space = CGColorSpace::new_device_rgb()?;
    let mut data = vec![0u8; ICON_PX * ICON_PX * 4];
    unsafe extern "C-unwind" {
        fn CGBitmapContextCreate(
            data: *mut std::ffi::c_void, w: usize, h: usize, bpc: usize, bpr: usize,
            space: Option<&CGColorSpace>, info: u32,
        ) -> Option<std::ptr::NonNull<CGContext>>;
    }
    let ctx = unsafe {
        CGBitmapContextCreate(
            data.as_mut_ptr().cast(), ICON_PX, ICON_PX, 8, ICON_PX * 4, Some(&space),
            CGImageAlphaInfo::PremultipliedLast.0,
        )
    }?;
    let ctx = unsafe { objc2_core_foundation::CFRetained::from_raw(ctx) };
    CGContext::set_interpolation_quality(Some(&ctx), CGInterpolationQuality::High);
    CGContext::draw_image(
        Some(&ctx),
        CGRect::new(CGPoint::new(0.0, 0.0), CGSize::new(ICON_PX as f64, ICON_PX as f64)),
        Some(&cg),
    );
    drop(ctx);
    unpremultiply(&mut data);
    let png = encode_png(ICON_PX as u32, ICON_PX as u32, &data)?;
    Some(format!("data:image/png;base64,{}", base64_encode(&png)))
}

fn unpremultiply(rgba: &mut [u8]) {
    for px in rgba.as_chunks_mut::<4>().0 {
        let a = u32::from(px[3]);
        if a != 0 && a != 255 {
            for c in &mut px[..3] {
                *c = ((u32::from(*c) * 255 + a / 2) / a).min(255) as u8;
            }
        }
    }
}

fn encode_png(width: u32, height: u32, rgba: &[u8]) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header().ok()?.write_image_data(rgba).ok()?;
    Some(out)
}

pub fn base64_encode(data: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(data.len().div_ceil(3) * 4);
    for chunk in data.chunks(3) {
        let (b0, b1, b2) = (chunk[0], chunk.get(1).copied().unwrap_or(0), chunk.get(2).copied().unwrap_or(0));
        out.push(TABLE[(b0 >> 2) as usize] as char);
        out.push(TABLE[(((b0 & 3) << 4) | (b1 >> 4)) as usize] as char);
        out.push(if chunk.len() > 1 { TABLE[(((b1 & 15) << 2) | (b2 >> 6)) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(b2 & 63) as usize] as char } else { '=' });
    }
    out
}

fn icon_cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(Default::default)
}

/// 按文件路径取图标（.app 或可执行文件），结果按路径缓存
pub fn icon_for_path(path: &str) -> String {
    if let Some(hit) = icon_cache().lock().unwrap().get(path) {
        return hit.clone();
    }
    let image = NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(path));
    let url = icon_data_url(&image).unwrap_or_default();
    icon_cache().lock().unwrap().insert(path.to_owned(), url.clone());
    url
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn identity_prefers_bundle_then_lowercase_exec() {
        assert_eq!(identity(Some("com.google.Chrome"), Some("Google Chrome")), "com.google.Chrome");
        assert_eq!(identity(Some(" "), Some("Foo")), "foo");
        assert_eq!(identity(None, Some("Bar")), "bar");
        assert_eq!(identity(None, None), "");
    }

    #[test]
    fn base64_matches_reference() {
        assert_eq!(base64_encode(b"Man"), "TWFu");
        assert_eq!(base64_encode(b"Ma"), "TWE=");
        assert_eq!(base64_encode(b"M"), "TQ==");
    }

    #[test]
    fn unpremultiply_restores_color() {
        let mut px = [64u8, 32, 0, 128];
        unpremultiply(&mut px);
        assert_eq!(px, [128, 64, 0, 128]);
    }

    #[test]
    fn finder_icon_renders() {
        let url = icon_for_path("/System/Library/CoreServices/Finder.app");
        assert!(url.starts_with("data:image/png;base64,"), "{}", url.len());
    }
}
