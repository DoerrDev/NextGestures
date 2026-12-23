//! 快捷键录制。
//!
//! 录制期间装一个 CGEventTap（SessionEventTap、HeadInsert、可吞键）把按键全部吞掉：
//! 事件 tap 先于 Carbon 全局热键和系统快捷键，所以能录到已被占用的组合键而不触发它们。
//! 需要辅助功能权限；没有权限时 tap 创建失败，只能记日志（begin 没有返回值）。
//! 修饰键在 macOS 上是 kCGEventFlagsChanged，按设备相关位区分按下/抬起并转成按键事件。

use std::ffi::c_void;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::ptr::NonNull;
use std::sync::atomic::{AtomicBool, Ordering::Relaxed};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow};
use objc2_core_foundation::{CFMachPort, CFRetained, CFRunLoop, kCFRunLoopCommonModes, kCFRunLoopDefaultMode};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventTapLocation, CGEventTapOptions, CGEventTapPlacement,
    CGEventTapProxy, CGEventType,
};

use super::input::{MAGIC, key_name};
use super::keys::{self, ALT, CTRL, META, SHIFT};

pub mod sequence;

/// 录完后继续吞键直到全部松开；这么久没有任何按键事件就认为抬起事件丢了，直接收工
const DRAIN_IDLE: Duration = Duration::from_secs(2);
pub(crate) const NO_PERMISSION: &str = "需要在系统设置中授予辅助功能权限";

/// 输出顺序，与前端展示一致
const MOD_NAMES: [(u32, &str); 4] = [(CTRL, "ctrl"), (ALT, "alt"), (SHIFT, "shift"), (META, "win")];

pub use crate::types::KeyRecEvent;

// ---- 事件 tap 通用运行器（序列录制共用） ----

/// 可跨线程停止 tap 所在的 run loop
pub(crate) struct Stopper {
    run_loop: CFRetained<CFRunLoop>,
    flag: AtomicBool,
}

// CFRunLoopStop / CFRunLoopWakeUp 本身线程安全
unsafe impl Send for Stopper {}
unsafe impl Sync for Stopper {}

impl Stopper {
    pub(crate) fn stop(&self) {
        self.flag.store(true, Relaxed);
        self.run_loop.stop();
    }
}

type Handler<'a> = dyn FnMut(CGEventType, &CGEvent, &Stopper) -> bool + 'a;

struct Ctx<'a, 'b> {
    handler: &'a mut Handler<'b>,
    stopper: Arc<Stopper>,
    tap: *const CFMachPort,
}

unsafe extern "C-unwind" fn tap_callback(
    _proxy: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    info: *mut c_void,
) -> *mut CGEvent {
    let ctx = unsafe { &mut *(info as *mut Ctx) };
    if kind == CGEventType::TapDisabledByTimeout || kind == CGEventType::TapDisabledByUserInput {
        if !ctx.tap.is_null() {
            CGEvent::tap_enable(unsafe { &*ctx.tap }, true);
        }
        return event.as_ptr();
    }
    let ev = unsafe { event.as_ref() };
    // 我们自己合成的按键（手势动作）照常放行
    if CGEvent::integer_value_field(Some(ev), CGEventField::EventSourceUserData) == MAGIC {
        return event.as_ptr();
    }
    let swallow = catch_unwind(AssertUnwindSafe(|| (ctx.handler)(kind, ev, &ctx.stopper)))
        .unwrap_or(false);
    if swallow { std::ptr::null_mut() } else { event.as_ptr() }
}

/// 在当前线程装 tap 并跑 run loop，直到 Stopper::stop。
/// tap 建好（或失败）后调 `ready`，之后阻塞到结束。handler 返回 true 表示吞掉该事件。
pub(crate) fn run_tap(
    handler: &mut Handler,
    ready: impl FnOnce(Result<Arc<Stopper>>),
) {
    let Some(run_loop) = CFRunLoop::current() else {
        return ready(Err(anyhow!("无法获取 run loop")));
    };
    let stopper = Arc::new(Stopper { run_loop, flag: AtomicBool::new(false) });
    let mut ctx = Ctx { handler, stopper: stopper.clone(), tap: std::ptr::null() };
    let mask: u64 = (1 << CGEventType::KeyDown.0)
        | (1 << CGEventType::KeyUp.0)
        | (1 << CGEventType::FlagsChanged.0);
    let tap = unsafe {
        CGEvent::tap_create(
            CGEventTapLocation::SessionEventTap,
            CGEventTapPlacement::HeadInsertEventTap,
            CGEventTapOptions::Default,
            mask,
            Some(tap_callback),
            &mut ctx as *mut Ctx as *mut c_void,
        )
    };
    let Some(tap) = tap else {
        return ready(Err(anyhow!(NO_PERMISSION)));
    };
    ctx.tap = &*tap;
    let Some(source) = CFMachPort::new_run_loop_source(None, Some(&tap), 0) else {
        return ready(Err(anyhow!("创建 run loop source 失败")));
    };
    stopper.run_loop.add_source(Some(&source), unsafe { kCFRunLoopCommonModes });
    CGEvent::tap_enable(&tap, true);
    ready(Ok(stopper.clone()));
    // 用带超时的 run_in_mode：stop 早于 run loop 启动时也不会漏
    while !stopper.flag.load(Relaxed) {
        CFRunLoop::run_in_mode(unsafe { kCFRunLoopDefaultMode }, 0.5, false);
    }
    CGEvent::tap_enable(&tap, false);
    stopper.run_loop.remove_source(Some(&source), unsafe { kCFRunLoopCommonModes });
    tap.invalidate();
}

/// 事件对应的 (键码, 是否按下)；修饰键由 flagsChanged 的设备位判断。
/// CapsLock / Fn 等不是普通按键，返回 None。
pub(crate) fn key_of(kind: CGEventType, ev: &CGEvent) -> Option<(u32, bool)> {
    let code = CGEvent::integer_value_field(Some(ev), CGEventField::KeyboardEventKeycode) as u32;
    let flags = CGEvent::flags(Some(ev)).0;
    match kind {
        CGEventType::KeyDown => Some((code, true)),
        CGEventType::KeyUp => Some((code, false)),
        CGEventType::FlagsChanged => modifier_event(code, flags),
        _ => None,
    }
}

/// flagsChanged -> (修饰键码, 是否按下)
pub(crate) fn modifier_event(code: u32, flags: u64) -> Option<(u32, bool)> {
    let m = keys::modifier(code)?;
    Some((code, flags & m.device != 0))
}

// ---- 快捷键录制 ----

struct Active {
    generation: u64,
    /// (所属会话代数, 停止句柄)；None 表示还没起来或已脱离
    running: Option<(u64, Arc<Stopper>)>,
}

static ACTIVE: Mutex<Active> = Mutex::new(Active { generation: 0, running: None });

/// 开始录制，回调在事件 tap 线程里执行。
/// 录到组合键后会话自行结束；同一时刻只有一个会话，重复调用会顶掉上一个。
pub fn begin(allow_modifier: bool, cb: impl Fn(KeyRecEvent) + Send + 'static) {
    cancel();
    let generation = ACTIVE.lock().unwrap().generation;
    std::thread::Builder::new()
        .name("key-recorder".into())
        .spawn(move || run(generation, allow_modifier, cb))
        .expect("spawn key-recorder thread");
}

/// 取消录制。已经录到键、正在等按键松开的会话不受影响，它会自己退出
pub fn cancel() {
    let mut active = ACTIVE.lock().unwrap();
    active.generation += 1;
    if let Some((_, stopper)) = active.running.take() {
        stopper.stop();
    }
}

/// 让会话脱离 ACTIVE，之后的 cancel 不会再打断它
fn detach(generation: u64) {
    let mut active = ACTIVE.lock().unwrap();
    if active.running.as_ref().is_some_and(|(g, _)| *g == generation) {
        active.running = None;
    }
}

fn run(generation: u64, allow_modifier: bool, cb: impl Fn(KeyRecEvent)) {
    let mut single = crate::types::ModifierRecorder::default();
    let mut state = State::new();
    let mut handler = |kind: CGEventType, ev: &CGEvent, stopper: &Stopper| {
        let Some((code, down)) = key_of(kind, ev) else {
            return false;
        };
        let (swallow, out) = on_key(&mut state, code, down);
        match out {
            Some(Out::Mods(mods)) => {
                if allow_modifier && let Some(bit) = single.update(mods) {
                    detach(generation);
                    cb(KeyRecEvent::Done(mod_names(bit)));
                    stopper.stop();
                } else {
                    cb(KeyRecEvent::Mods(mod_names(mods)));
                }
            }

            Some(Out::Done(mods, code)) => {
                // 前端收到结果后会调 cancel，不能让它在按键松开前把 tap 拆掉，
                // 否则长按产生的重复按键会漏给占用这个快捷键的程序
                detach(generation);
                if let Some(key) = key_name(code) {
                    let mut keys = mod_names(mods);
                    keys.push(key);
                    cb(KeyRecEvent::Done(keys));
                }
            }
            Some(Out::Quit) => stopper.stop(),
            None => {}
        }
        swallow
    };
    run_tap(&mut handler, |res| match res {
        Ok(stopper) => {
            let mut active = ACTIVE.lock().unwrap();
            if active.generation != generation {
                stopper.stop();
            } else {
                active.running = Some((generation, stopper));
            }
        }
        Err(e) => log::error!("安装键盘事件 tap 失败: {e}"),
    });
    detach(generation);
}

fn mod_names(mods: u32) -> Vec<String> {
    MOD_NAMES.iter().filter(|(bit, _)| mods & bit != 0).map(|(_, n)| n.to_string()).collect()
}

fn mod_bit(code: u32) -> Option<u32> {
    keys::modifier(code).map(|m| m.bit)
}

struct State {
    /// 按下被我们吞掉、还没松开的键
    held: Vec<u32>,
    mods: u32,
    /// 已经录到主键，只剩等所有键松开
    done: bool,
    last: Instant,
}

impl State {
    fn new() -> Self {
        Self { held: Vec::new(), mods: 0, done: false, last: Instant::now() }
    }
}

#[derive(Debug, PartialEq, Eq)]
enum Out {
    Mods(u32),
    Done(u32, u32),
    Quit,
}

/// 返回 (是否吞掉, 需要通知的事情)
fn on_key(st: &mut State, code: u32, down: bool) -> (bool, Option<Out>) {
    if st.done && st.last.elapsed() > DRAIN_IDLE {
        st.held.clear();
        return (false, Some(Out::Quit));
    }

    if !down {
        // 只吞我们吞过按下的键；录制开始前就按着的键，抬起必须正常送达，否则会卡键
        let Some(i) = st.held.iter().position(|&v| v == code) else {
            return (false, None);
        };
        st.held.swap_remove(i);
        st.last = Instant::now();
        if st.done {
            return (true, st.held.is_empty().then_some(Out::Quit));
        }
        // 左右两个同类修饰键都松开才算松开
        if let Some(bit) = mod_bit(code)
            && !st.held.iter().any(|&v| mod_bit(v) == Some(bit))
        {
            st.mods &= !bit;
            return (true, Some(Out::Mods(st.mods)));
        }
        return (true, None);
    }

    let hold = |st: &mut State| {
        if !st.held.contains(&code) {
            st.held.push(code);
        }
        st.last = Instant::now();
    };

    if st.done {
        hold(st);
        return (true, None);
    }
    if let Some(bit) = mod_bit(code) {
        hold(st);
        let changed = st.mods & bit == 0;
        st.mods |= bit;
        return (true, changed.then_some(Out::Mods(st.mods)));
    }
    // 不认识的键（小键盘、CapsLock 等）不参与录制，原样放行
    if key_name(code).is_none() {
        return (false, None);
    }
    hold(st);
    st.done = true;
    (true, Some(Out::Done(st.mods, code)))
}

#[cfg(test)]
mod tests {
    use super::*;

    const LCMD: u32 = 0x37;
    const LCTRL: u32 = 0x3B;
    const RCTRL: u32 = 0x3E;
    const LSHIFT: u32 = 0x38;
    const LEFT: u32 = 0x7B;
    const F1: u32 = 0x7A;
    const KP0: u32 = 0x52;

    #[test]
    fn single_command_finishes_on_release() {
        let mut st = State::new();
        let mut single = crate::types::ModifierRecorder::default();
        for down in [true, false] {
            let (true, Some(Out::Mods(mods))) = on_key(&mut st, LCMD, down) else {
                panic!("expected a modifier event");
            };
            assert_eq!(single.update(mods), (!down).then_some(META));
        }
        assert_eq!(mod_names(META), ["win"]);
    }

    #[test]
    fn records_cmd_arrow_and_swallows_until_released() {
        let mut st = State::new();
        assert_eq!(on_key(&mut st, LCMD, true), (true, Some(Out::Mods(META))));
        // 修饰键长按重复不再通知
        assert_eq!(on_key(&mut st, LCMD, true), (true, None));
        assert_eq!(on_key(&mut st, LEFT, true), (true, Some(Out::Done(META, LEFT))));
        assert_eq!(on_key(&mut st, LEFT, true), (true, None));
        assert_eq!(on_key(&mut st, LEFT, false), (true, None));
        assert_eq!(on_key(&mut st, LCMD, false), (true, Some(Out::Quit)));
    }

    #[test]
    fn bare_key_is_recorded_without_modifiers() {
        let mut st = State::new();
        assert_eq!(on_key(&mut st, F1, true), (true, Some(Out::Done(0, F1))));
        assert_eq!(on_key(&mut st, F1, false), (true, Some(Out::Quit)));
    }

    #[test]
    fn releasing_a_modifier_before_the_main_key_drops_it() {
        let mut st = State::new();
        on_key(&mut st, LCTRL, true);
        assert_eq!(on_key(&mut st, RCTRL, true), (true, None));
        assert_eq!(on_key(&mut st, LSHIFT, true), (true, Some(Out::Mods(CTRL | SHIFT))));
        assert_eq!(on_key(&mut st, LCTRL, false), (true, None));
        assert_eq!(on_key(&mut st, RCTRL, false), (true, Some(Out::Mods(SHIFT))));
        assert_eq!(on_key(&mut st, F1, true), (true, Some(Out::Done(SHIFT, F1))));
    }

    #[test]
    fn keys_held_before_recording_and_unknown_keys_pass_through() {
        let mut st = State::new();
        assert_eq!(on_key(&mut st, LCTRL, false), (false, None));
        assert_eq!(on_key(&mut st, KP0, true), (false, None));
        assert_eq!(on_key(&mut st, KP0, false), (false, None));
        assert!(!st.done);
    }

    #[test]
    fn stale_drain_gives_up_and_lets_keys_through() {
        let mut st = State::new();
        on_key(&mut st, F1, true);
        st.last = Instant::now() - DRAIN_IDLE - Duration::from_millis(1);
        assert_eq!(on_key(&mut st, F1, true), (false, Some(Out::Quit)));
    }

    #[test]
    fn flags_changed_uses_device_bits() {
        // 左右 Command 同时按着，松开左边后通用位仍在，设备位只剩右边
        let both = 0x0010_0000 | 0x8 | 0x10;
        let right_only = 0x0010_0000 | 0x10;
        assert_eq!(modifier_event(0x37, both), Some((0x37, true)));
        assert_eq!(modifier_event(0x37, right_only), Some((0x37, false)));
        assert_eq!(modifier_event(0x36, right_only), Some((0x36, true)));
        // CapsLock / Fn 不是修饰键事件
        assert_eq!(modifier_event(0x39, 0x10000), None);
        assert_eq!(modifier_event(0x3F, 0x800000), None);
    }

    #[test]
    fn modifier_names_keep_display_order() {
        assert_eq!(mod_names(META | CTRL), ["ctrl", "win"]);
    }
}
