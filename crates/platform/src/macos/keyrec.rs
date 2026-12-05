//! 快捷键录制。TODO(macos-phase2): 用 CGEventTap 吞键录制。

pub use crate::types::KeyRecEvent;

pub mod sequence;

/// 开始录制；桩实现不会回调
pub fn begin(_cb: impl Fn(KeyRecEvent) + Send + 'static) {}

pub fn cancel() {}
