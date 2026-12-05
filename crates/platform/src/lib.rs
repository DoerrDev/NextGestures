mod types;
pub use types::{Chord, HookEvent, InstalledApp, KeyRecEvent, PinContent, WindowInfo};

#[cfg(windows)]
mod windows;
#[cfg(target_os = "macos")]
mod macos;

#[cfg(windows)]
pub use windows::{clipboard, hook, hotkey, input, keyrec, pin, shell, window};
#[cfg(windows)]
pub use windows::region::select_region;
#[cfg(windows)]
pub use windows::pin_toolbar::{
    RecordingButton, draw_recording_button, paint_toolbar_surface, release_toolbar_frame,
    set_toolbar_rounding, show_toolbar_frame,
};
#[cfg(target_os = "macos")]
pub use macos::{clipboard, hook, hotkey, input, keyrec, permissions, pin, shell, window};

#[cfg(not(any(windows, target_os = "macos")))]
compile_error!("目前仅支持 Windows 与 macOS");

/// 鼠标状态快照
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MouseState {
    pub x: i32,
    pub y: i32,
    pub left: bool,
    pub right: bool,
    pub middle: bool,
    pub x1: bool,
    pub x2: bool,
    /// 累计滚轮刻度，向上为正
    pub wheel: i32,
}
