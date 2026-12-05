//! 剪贴板。TODO(macos-phase2): 用 NSPasteboard 实现。

use anyhow::{Result, anyhow};

pub use crate::types::PinContent;

pub fn get_text() -> Result<String> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn set_text(_text: &str) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn set_image_bgra(_width: i32, _height: i32, _pixels: &[u8]) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

/// 向前台窗口发 Cmd+C 取当前选中文本，取完还原原剪贴板内容
pub fn read_selection() -> Result<String> {
    Err(anyhow!("macOS 暂未实现"))
}

/// 剪贴板内容每次变化都会递增（NSPasteboard.changeCount）
pub fn sequence_number() -> u32 {
    0
}

pub fn pin_content() -> Result<Option<PinContent>> {
    Ok(None)
}
