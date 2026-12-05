//! 全局鼠标钩子。TODO(macos-phase2): 用 CGEventTap 实现，参照 windows/hook.rs。

use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::thread::JoinHandle;

use crossbeam_channel::Sender;

pub use crate::types::HookEvent;

static ENABLED: AtomicBool = AtomicBool::new(true);

pub fn set_trigger_mask(_mask: u8) {}

/// 允许无按键触发的边角掩码（Region::bit）
pub fn set_region_mask(_mask: u8) {}

/// 边角单击掩码（Region::click_bit）
pub fn set_click_mask(_mask: u32) {}

pub fn set_hover(_on: bool) {}

pub fn set_move_threshold(_px: i32) {}

pub fn set_enabled(on: bool) {
    ENABLED.store(on, Relaxed);
}

pub fn set_blacklist(names: Vec<String>) {
    super::blacklist::replace(names);
}

pub fn is_enabled() -> bool {
    ENABLED.load(Relaxed)
}

pub fn begin_pick() {}

pub fn cancel_pick() {}

/// 取走累计的滚轮刻度
pub fn take_wheel() -> i32 {
    0
}

/// 桩：只占住 tx，不产生任何事件
pub fn start(tx: Sender<HookEvent>) -> JoinHandle<()> {
    log::warn!("macOS 鼠标钩子暂未实现");
    std::thread::Builder::new()
        .name("hook".into())
        .spawn(move || {
            let _tx = tx;
            loop {
                std::thread::park();
            }
        })
        .expect("spawn hook thread")
}
