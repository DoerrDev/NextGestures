//! 全局快捷键。TODO(macos-phase2): 用 CGEventTap 或 Carbon RegisterEventHotKey 实现。

use anyhow::{Result, anyhow};

use super::input::parse_key;
pub use crate::types::Chord;

impl Chord {
    /// TODO(macos-phase2): 修饰键位按 types::Chord 的约定，主键码为 macOS keycode
    pub fn parse(keys: &[String]) -> Result<Self> {
        let _ = keys.iter().map(|k| parse_key(k)).count();
        Err(anyhow!("macOS 暂未实现"))
    }

    pub fn wait_for_release(self) -> bool {
        true
    }
}

pub type Binding = (Chord, String);

pub struct ReplayGuard;

pub fn suppress_during_replay() -> ReplayGuard {
    ReplayGuard
}

pub fn start(_on_hotkey: impl Fn(Chord) + Send + 'static) {}

pub fn set(_bindings: Vec<Binding>, _strict: bool) -> Result<()> {
    Ok(())
}

pub fn failures() -> Vec<String> {
    Vec::new()
}
