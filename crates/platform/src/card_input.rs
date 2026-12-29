//! Native selection geometry and passive input observation for the floating card.

#[derive(Debug)]
pub struct EmptySelection;

impl std::fmt::Display for EmptySelection {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("没有选中可复制的文字")
    }
}

impl std::error::Error for EmptySelection {}

#[derive(Clone, Copy, Debug)]
pub enum Dismiss {
    Escape,
    MouseDown(i32, i32),
    Wheel(i32, i32, i32),
    /// 未按修饰键时按下的数字键 1-9（目前只有 Windows 上报）；观察者返回 true 时吞掉这次按键
    Choice(u8),
}

#[cfg(windows)]
#[path = "windows/card_input.rs"]
mod imp;
#[cfg(target_os = "macos")]
#[path = "macos/card_input.rs"]
mod imp;

pub use imp::{foreground_token, selection, selection_anchor, watch_dismiss};
