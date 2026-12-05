#[cfg(windows)]
mod win;
#[cfg(windows)]
pub use win::{is_enabled, set_enabled};

#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
pub use mac::{is_enabled, set_enabled};
