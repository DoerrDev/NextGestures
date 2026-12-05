//! 窗口与前台程序查询。TODO(macos-phase2): NSWorkspace / CGWindowList。

pub use crate::types::WindowInfo;

/// 前台窗口是否全屏
pub fn foreground_fullscreen() -> bool {
    false
}

/// 前台窗口的平台句柄（macOS 暂用前台进程 pid）
pub fn foreground_hwnd() -> usize {
    0
}

pub fn foreground_exe() -> String {
    String::new()
}

pub fn root_hwnd_at(_pt: (i32, i32)) -> isize {
    0
}

pub fn exe_at_point(_pt: (i32, i32)) -> String {
    String::new()
}

pub fn window_info_from_point(_pt: (i32, i32)) -> Option<WindowInfo> {
    None
}

/// 拾取态下把光标换成十字准心，`restore_cursor` 还原
pub fn set_pick_cursor() {}

pub fn restore_cursor() {}
