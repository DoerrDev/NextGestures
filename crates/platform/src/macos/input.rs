//! 合成输入与光标查询。TODO(macos-phase2): 用 CGEvent 实现。

use anyhow::{Result, anyhow};
use gesture_core::{KeySequenceEvent, TriggerButton};

use crate::MouseState;

pub fn cursor_pos() -> (i32, i32) {
    (0, 0)
}

pub fn mouse_state() -> MouseState {
    MouseState::default()
}

pub fn click(_btn: TriggerButton) {}

pub fn press(_btn: TriggerButton) {}

pub fn send_hotkey(_keys: &[String]) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn replay_sequence(_events: &[KeySequenceEvent]) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

/// 配置里的按键名 -> macOS keycode
pub fn parse_key(_name: &str) -> Option<u32> {
    None
}

/// parse_key 的反向；修饰键不在此列
pub fn key_name(_code: u32) -> Option<String> {
    None
}
