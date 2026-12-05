//! macOS 原生后端。

mod appinfo;
pub mod clipboard;
pub mod hook;
pub mod hotkey;
pub mod input;
mod keys;
pub mod keyrec;
pub mod shell;
pub mod window;

mod blacklist;
pub mod permissions;
