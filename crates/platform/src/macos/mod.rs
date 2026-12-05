//! macOS 后端。pin 仍是桩实现，第 3 阶段由跨平台 webview 取代（见 docs/macos-port）。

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
