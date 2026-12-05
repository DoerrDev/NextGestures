//! 按键序列录制。TODO(macos-phase2)

use anyhow::{Result, anyhow};
use gesture_core::KeySequenceEvent;

pub fn begin(
    _id: String,
    _owner: usize,
    _on_event: impl Fn(KeySequenceEvent) + Send + 'static,
) -> Result<()> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn stop(_id: &str) -> Result<Vec<KeySequenceEvent>> {
    Err(anyhow!("macOS 暂未实现"))
}

pub fn cancel(_id: Option<&str>) {}
