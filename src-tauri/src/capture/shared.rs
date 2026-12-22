//! Zero-copy frame hand-off to the selection page through WebView2 shared memory.
//!
//! The custom protocol path copies the whole RGBA frame through an IStream, which costs
//! about 100ms for a 1080p frame. A shared buffer only costs one memcpy on this side.

use std::cell::RefCell;

use anyhow::{Context, Result};
use gesture_platform::capture::Frame;
use webview2_com::Microsoft::Web::WebView2::Win32::{
    COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE, ICoreWebView2_17, ICoreWebView2Environment12,
    ICoreWebView2SharedBuffer,
};
use wv_core::{HSTRING, Interface, PCWSTR};

thread_local! {
    /// Releasing our reference detaches the script's ArrayBuffer, so each window's buffer
    /// stays alive (on the main thread, as COM objects are not Send) until the page confirms painting or the session ends.
    static LIVE: RefCell<Vec<(String, ICoreWebView2SharedBuffer)>> = const { RefCell::new(Vec::new()) };
}

/// Drops the buffer posted to `label`. Must run on the main thread.
pub fn release(label: &str) {
    LIVE.with_borrow_mut(|live| live.retain(|(owner, _)| owner != label));
}

/// Posts `frame` to the page; the script receives it as a `sharedbufferreceived` event
/// whose `additionalData` is `{ w, h }`. Must run on the main thread.
pub fn post(label: String, webview: &tauri::webview::PlatformWebview, frame: &Frame) -> Result<()> {
    unsafe {
        let core = webview
            .controller()
            .CoreWebView2()
            .context("WebView2 未就绪")?
            .cast::<ICoreWebView2_17>()
            .context("WebView2 版本过旧，不支持共享内存")?;
        let environment = webview
            .environment()
            .cast::<ICoreWebView2Environment12>()
            .context("WebView2 版本过旧，不支持共享内存")?;
        let buffer = environment
            .CreateSharedBuffer(frame.rgba.len() as u64)
            .context("创建共享内存失败")?;
        let mut data = std::ptr::null_mut();
        buffer.Buffer(&mut data).context("读取共享内存失败")?;
        anyhow::ensure!(!data.is_null(), "共享内存地址为空");
        std::ptr::copy_nonoverlapping(frame.rgba.as_ptr(), data, frame.rgba.len());
        let meta = HSTRING::from(format!(r#"{{"w":{},"h":{}}}"#, frame.w, frame.h));
        core.PostSharedBufferToScript(
            &buffer,
            COREWEBVIEW2_SHARED_BUFFER_ACCESS_READ_WRITE,
            PCWSTR(meta.as_ptr()),
        )
        .context("发送共享内存失败")?;
        LIVE.with_borrow_mut(|live| {
            live.retain(|(owner, _)| *owner != label);
            live.push((label, buffer));
        });
        Ok(())
    }
}
