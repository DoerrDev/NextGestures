//! Native selection geometry and passive input observation for the floating card.

#[derive(Clone, Copy, Debug)]
pub enum Dismiss {
    Escape,
    MouseDown(i32, i32),
    Wheel(i32, i32, i32),
}

#[cfg(windows)]
#[path = "windows/card_input.rs"]
mod imp;
#[cfg(target_os = "macos")]
#[path = "macos/card_input.rs"]
mod imp;

pub use imp::{foreground_token, selection, selection_anchor, watch_dismiss};
