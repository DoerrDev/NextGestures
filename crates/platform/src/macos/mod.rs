//! macOS 后端。TODO(macos-phase2): 各模块目前是桩实现，按文件分工补全。

mod appinfo;
pub mod clipboard;
pub mod hook;
pub mod hotkey;
pub mod input;
mod keys;
pub mod keyrec;
pub mod pin;
pub mod shell;
pub mod window;

mod blacklist;
pub mod permissions;
