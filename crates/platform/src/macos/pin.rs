//! 贴图。TODO(macos-phase3): 由跨平台 webview 实现取代。

use anyhow::{Result, anyhow};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bounds {
    pub x: i32,
    pub y: i32,
    pub width: i32,
    pub height: i32,
}

fn unsupported<T>() -> Result<T> {
    Err(anyhow!("macOS 暂不支持贴图"))
}

pub fn request_screenshot_pin() -> Result<bool> {
    Ok(false)
}

pub fn open(_bounds: Bounds) -> Result<()> {
    unsupported()
}

pub fn screenshot(_captured: impl FnOnce()) -> Result<()> {
    unsupported()
}

pub fn paste() -> Result<()> {
    unsupported()
}
