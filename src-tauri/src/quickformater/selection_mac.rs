//! macOS 的选区读取与替换，对应 Windows 版 selection.rs 的 capture / replace / copy_result。
//! 取词先走辅助功能 API，失败再模拟 Cmd+C；替换为临时写剪贴板 + Cmd+V，随后还原原剪贴板。

use anyhow::{Result, ensure};
use gesture_platform::clipboard;

/// 取当前选中文字（空选区报错）
pub fn capture() -> Result<String> {
    let text = clipboard::read_selection()?;
    ensure!(!text.trim().is_empty(), "没有选中可复制的文字");
    Ok(text)
}

/// 选区仍是 `original` 时用 `result` 替换它；返回是否已粘贴。
/// `active` 为 false（用户取消等）时不动作
pub fn replace(original: &str, result: &str, active: impl Fn() -> bool) -> Result<bool> {
    if !active() || capture().as_deref().ok() != Some(original) || !active() {
        return Ok(false);
    }
    clipboard::replace_selection(result)
}

/// 把结果正式放进剪贴板（不还原）
pub fn copy_result(text: &str) -> Result<()> {
    clipboard::set_text(text)
}
