pub mod card_input;
pub mod diagnostics;
pub mod capture;
pub mod input_guard;
pub mod pause;
mod types;
pub use types::{Chord, HookEvent, InstalledApp, KeyRecEvent, PinContent, WindowInfo};

#[cfg(windows)]
mod windows;
#[cfg(target_os = "macos")]
mod macos;

#[cfg(windows)]
pub use windows::{clipboard, hook, hotkey, input, keyrec, shell, window};
#[cfg(target_os = "macos")]
pub use macos::{clipboard, hook, hotkey, input, keyrec, permissions, shell, window};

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

// Shared by the Windows hook and macOS event tap. No locks, timers or position
// logging on the input path. Native millisecond counters wrap every ~49 days.
fn report_pointer_activity(now: u32, tx: Option<&crossbeam_channel::Sender<HookEvent>>) {
    thread_local! {
        static LAST: std::cell::Cell<Option<u32>> = const { std::cell::Cell::new(None) };
    }
    LAST.with(|last| {
        if last.get().is_some_and(|at| now.wrapping_sub(at) < 1000) {
            return;
        }
        last.set(Some(now));
        if let Some(tx) = tx {
            diagnostics::enqueue(tx, HookEvent::PointerActivity);
        }
    });
}

#[cfg(test)]
mod activity_tests {
    use super::*;

    #[test]
    fn activity_is_immediate_then_throttled_across_tick_wrap() {
        let (tx, rx) = crossbeam_channel::bounded(8);
        for now in [u32::MAX - 100, u32::MAX, 0, 898, 899, 70_000] {
            report_pointer_activity(now, Some(&tx));
        }
        assert_eq!(rx.len(), 3);
    }
}
