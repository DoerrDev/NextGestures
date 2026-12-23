//! 全局快捷键：Carbon RegisterEventHotKey。单个修饰键例外，仅在用户选用它作为
//! 暂停切换键时，临时通过辅助功能事件 tap 判断是否单独按下，原样放行所有键。
//!
//! 选它而不是 CGEventTap：不需要辅助功能/输入监控权限，按键由系统吞掉，
//! 重复注册同一组合会返回错误码，可以填进 failures()。
//! 局限：只能发现本进程内的重复；与其他应用冲突时系统不报错（谁先注册谁生效）；
//! macOS 15 起系统拒绝只带 Option / Option+Shift 的组合（返回错误，进 failures）。
//!
//! 线程：热键事件投递到主线程的应用事件目标（Tauri 的 NSApplication 主循环会分发），
//! 回调在这里只转投到独立的 "hotkey" 线程再调用 on_hotkey（动作里可能 sleep 等松键）。
//! 注册/注销也切到主线程执行；在主线程直接调用时就地执行。

use std::collections::HashMap;
use std::ffi::c_void;
use std::sync::atomic::{AtomicUsize, Ordering::Relaxed};
use std::sync::{Arc, Mutex, OnceLock, mpsc};
use std::time::Duration;

use anyhow::{Context, Result, bail};
use objc2_core_graphics::{CGEvent, CGEventSource, CGEventSourceStateID, CGMouseButton};

use super::keys::{self, ALT, CTRL, META, SHIFT};

pub use crate::types::Chord;

pub(crate) fn single_modifier(name: &str) -> Option<u32> {
    keys::modifier(keys::parse_key(name)?).map(|m| m.bit)
}

pub(crate) fn held(chord: Chord) -> bool {
    let state = CGEventSourceStateID::CombinedSessionState;
    (chord.1 == crate::pause::NO_MAIN || CGEventSource::key_state(state, chord.1 as u16))
        && keys::bits_for_flags(CGEventSource::flags_state(state).0) & chord.0 == chord.0
}

pub(crate) struct ModifierWatch(Arc<super::keyrec::Stopper>);

impl ModifierWatch {
    pub fn new() -> Result<Self> {
        use super::keyrec;
        let (tx, rx) = mpsc::channel();
        std::thread::Builder::new().name("pause-modifier".into()).spawn(move || {
            keyrec::run_tap(&mut |kind, event, _| {
                let Some((code, down)) = keyrec::key_of(kind, event) else {
                    crate::pause::cancel_tap();
                    return false;
                };
                let bit = keys::modifier(code).map_or(0, |m| m.bit);
                let alone = || {
                    let flags = CGEvent::flags(Some(event)).0;
                    keys::bits_for_flags(flags) == bit
                        && !keys::MODIFIERS.iter().any(|m| m.code != code && flags & m.device != 0)
                        && !(0..5).any(|n| CGEventSource::button_state(
                            CGEventSourceStateID::CombinedSessionState, CGMouseButton(n)))
                };
                if REPLAYS.load(Relaxed) == 0
                    && let Some(chord) = crate::pause::key(bit, down, alone)
                    && let Some(events) = EVENTS.get()
                {
                    let _ = events.lock().unwrap().send(chord);
                }
                false
            }, |result| { let _ = tx.send(result); });
        })?;
        Ok(Self(rx.recv()??))
    }
}

impl Drop for ModifierWatch {
    fn drop(&mut self) {
        self.0.stop();
    }
}

impl Chord {
    pub fn parse(keys: &[String]) -> Result<Self> {
        let mut mods = 0;
        let mut key = None;
        for name in keys {
            let code = super::input::parse_key(name).with_context(|| format!("未知按键 {name}"))?;
            if let Some(m) = keys::modifier(code) {
                mods |= m.bit;
            } else if key.is_none() {
                key = Some(code);
            } else {
                bail!("快捷键只支持一个主键");
            }
        }
        Ok(Self(mods, key.context("请选择一个主键")?))
    }

    pub fn wait_for_release(self) -> bool {
        let deadline = std::time::Instant::now() + Duration::from_secs(2);
        let state = CGEventSourceStateID::CombinedSessionState;
        let down = || {
            CGEventSource::key_state(state, self.1 as u16)
                || keys::bits_for_flags(CGEventSource::flags_state(state).0) & self.0 != 0
        };
        while down() {
            if std::time::Instant::now() >= deadline {
                return false;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        true
    }
}

pub type Binding = (Chord, String);

// ---- Carbon FFI ----

type OSStatus = i32;
type EventTargetRef = *mut c_void;
type EventRef = *mut c_void;
type EventHandlerCallRef = *mut c_void;
type EventHandlerRef = *mut c_void;
type EventHotKeyRef = *mut c_void;

#[repr(C)]
struct EventTypeSpec {
    class: u32,
    kind: u32,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct EventHotKeyID {
    signature: u32,
    id: u32,
}

type EventHandlerProc =
    extern "C" fn(EventHandlerCallRef, EventRef, *mut c_void) -> OSStatus;

#[link(name = "Carbon", kind = "framework")]
unsafe extern "C" {
    fn GetApplicationEventTarget() -> EventTargetRef;
    fn InstallEventHandler(
        target: EventTargetRef,
        handler: EventHandlerProc,
        num_types: u32,
        list: *const EventTypeSpec,
        user_data: *mut c_void,
        out: *mut EventHandlerRef,
    ) -> OSStatus;
    fn RegisterEventHotKey(
        key_code: u32,
        modifiers: u32,
        id: EventHotKeyID,
        target: EventTargetRef,
        options: u32,
        out: *mut EventHotKeyRef,
    ) -> OSStatus;
    fn UnregisterEventHotKey(hotkey: EventHotKeyRef) -> OSStatus;
    fn GetEventParameter(
        event: EventRef,
        name: u32,
        desired_type: u32,
        actual_type: *mut u32,
        size: usize,
        actual_size: *mut usize,
        data: *mut c_void,
    ) -> OSStatus;
}

#[link(name = "System")]
unsafe extern "C" {
    fn pthread_main_np() -> i32;
    static _dispatch_main_q: c_void;
    fn dispatch_async_f(queue: *const c_void, ctx: *mut c_void, work: extern "C" fn(*mut c_void));
}

const K_EVENT_CLASS_KEYBOARD: u32 = u32::from_be_bytes(*b"keyb");
const K_EVENT_HOTKEY_PRESSED: u32 = 5;
const K_EVENT_PARAM_DIRECT_OBJECT: u32 = u32::from_be_bytes(*b"----");
const TYPE_EVENT_HOTKEY_ID: u32 = u32::from_be_bytes(*b"hkid");
const SIGNATURE: u32 = u32::from_be_bytes(*b"NGST");
const EVENT_NOT_HANDLED: OSStatus = -9874;

/// Chord 修饰键位 -> Carbon 修饰键位（cmdKey/shiftKey/optionKey/controlKey）
fn carbon_mods(mods: u32) -> u32 {
    let mut m = 0;
    for (bit, carbon) in [(META, 0x100), (SHIFT, 0x200), (ALT, 0x800), (CTRL, 0x1000)] {
        if mods & bit != 0 {
            m |= carbon;
        }
    }
    m
}

// ---- 状态 ----

/// 已注册的热键：id -> Chord，事件回调用它反查
static IDS: Mutex<Vec<(u32, Chord)>> = Mutex::new(Vec::new());
static REPLAYS: AtomicUsize = AtomicUsize::new(0);
static FAILURES: Mutex<Vec<(Chord, String)>> = Mutex::new(Vec::new());
/// 回调 -> 分发线程
static EVENTS: OnceLock<Mutex<mpsc::Sender<Chord>>> = OnceLock::new();
static STARTED: OnceLock<()> = OnceLock::new();

pub struct ReplayGuard;

pub fn suppress_during_replay() -> ReplayGuard {
    REPLAYS.fetch_add(1, Relaxed);
    ReplayGuard
}

impl Drop for ReplayGuard {
    fn drop(&mut self) {
        // 合成按键触发的热键事件可能还在主线程队列里，稍后再解除抑制
        std::thread::spawn(|| {
            std::thread::sleep(Duration::from_millis(150));
            REPLAYS.fetch_sub(1, Relaxed);
        });
    }
}

extern "C" fn on_event(_: EventHandlerCallRef, event: EventRef, _: *mut c_void) -> OSStatus {
    let mut id = EventHotKeyID { signature: 0, id: 0 };
    let status = unsafe {
        GetEventParameter(
            event,
            K_EVENT_PARAM_DIRECT_OBJECT,
            TYPE_EVENT_HOTKEY_ID,
            std::ptr::null_mut(),
            size_of::<EventHotKeyID>(),
            std::ptr::null_mut(),
            &mut id as *mut _ as *mut c_void,
        )
    };
    if status != 0 || id.signature != SIGNATURE {
        return EVENT_NOT_HANDLED;
    }
    if REPLAYS.load(Relaxed) == 0 {
        let chord = IDS.lock().unwrap().iter().find(|(i, _)| *i == id.id).map(|(_, c)| *c);
        if let (Some(chord), Some(tx)) = (chord, EVENTS.get()) {
            let _ = tx.lock().unwrap().send(chord);
        }
    }
    0
}

/// 安装事件处理并启动分发线程。需在 NSApplication 运行的进程里调用（Tauri setup 即可）
pub fn start(on_hotkey: impl Fn(Chord) + Send + 'static) {
    if STARTED.set(()).is_err() {
        return;
    }
    let (tx, rx) = mpsc::channel::<Chord>();
    let _ = EVENTS.set(Mutex::new(tx));
    std::thread::Builder::new()
        .name("hotkey".into())
        .spawn(move || {
            while let Ok(chord) = rx.recv() {
                on_hotkey(chord);
            }
        })
        .expect("spawn hotkey thread");
    on_main(|| {
        let spec = EventTypeSpec { class: K_EVENT_CLASS_KEYBOARD, kind: K_EVENT_HOTKEY_PRESSED };
        let mut handler = std::ptr::null_mut();
        let status = unsafe {
            InstallEventHandler(
                GetApplicationEventTarget(),
                on_event,
                1,
                &spec,
                std::ptr::null_mut(),
                &mut handler,
            )
        };
        if status != 0 {
            log::error!("安装快捷键事件处理失败: {status}");
        }
    });
}

/// 在主线程执行并等待结果；已在主线程则就地执行
fn on_main<T: Send + 'static>(f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    if unsafe { pthread_main_np() } == 1 {
        return Some(f());
    }
    let (tx, rx) = mpsc::sync_channel(1);
    let job: Box<dyn FnOnce() + Send> = Box::new(move || {
        let _ = tx.send(f());
    });
    extern "C" fn run(ctx: *mut c_void) {
        let job = unsafe { Box::from_raw(ctx as *mut Box<dyn FnOnce() + Send>) };
        job();
    }
    unsafe {
        dispatch_async_f(&raw const _dispatch_main_q, Box::into_raw(Box::new(job)) as *mut c_void, run)
    };
    rx.recv_timeout(Duration::from_secs(5)).ok()
}

pub fn set(bindings: Vec<Binding>, strict: bool) -> Result<()> {
    if STARTED.get().is_none() {
        bail!("快捷键服务尚未启动");
    }
    on_main(move || {
        let mut watch = MODIFIER_WATCH.lock().unwrap();
        crate::pause::apply(&mut watch, bindings, strict, |keys| {
            apply(ACTIVE.lock().unwrap().get_or_insert_with(Active::default), keys, strict)
        })
    })
        .context("快捷键服务无响应")?
}

struct Hotkey(EventHotKeyRef, u32);
unsafe impl Send for Hotkey {}

#[derive(Default)]
struct Active {
    map: HashMap<Chord, Hotkey>,
    next_id: u32,
}

static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);
static MODIFIER_WATCH: Mutex<Option<ModifierWatch>> = Mutex::new(None);

fn apply(active: &mut Active, bindings: Vec<Binding>, strict: bool) -> Result<()> {
    let mut added = Vec::new();
    let mut failed = Vec::new();
    for (chord, label) in &bindings {
        if active.map.contains_key(chord) {
            continue;
        }
        active.next_id = active.next_id % 0xbfff + 1;
        let id = active.next_id;
        let mut hk = std::ptr::null_mut();
        let status = unsafe {
            RegisterEventHotKey(
                chord.1,
                carbon_mods(chord.0),
                EventHotKeyID { signature: SIGNATURE, id },
                GetApplicationEventTarget(),
                0,
                &mut hk,
            )
        };
        if status != 0 {
            let message = format!("快捷键 {label} 注册失败，可能已被系统或其他程序占用（OSStatus {status}）");
            // 之前就注册不上的组合键已经在界面上提示过，不阻止用户修改别的快捷键
            let known = FAILURES.lock().unwrap().iter().any(|(c, _)| c == chord);
            if strict && !known {
                for c in added {
                    if let Some(h) = active.map.remove(&c) {
                        unregister(&h);
                    }
                }
                bail!("{message}");
            }
            log::warn!("{message}");
            failed.push((*chord, label.clone()));
        } else {
            active.map.insert(*chord, Hotkey(hk, id));
            IDS.lock().unwrap().push((id, *chord));
            added.push(*chord);
        }
    }
    active.map.retain(|chord, h| {
        if bindings.iter().any(|(desired, _)| chord == desired) {
            return true;
        }
        unregister(h);
        false
    });
    *FAILURES.lock().unwrap() = failed;
    Ok(())
}

fn unregister(h: &Hotkey) {
    unsafe { UnregisterEventHotKey(h.0) };
    IDS.lock().unwrap().retain(|(i, _)| *i != h.1);
}

/// 最近一次注册时被系统或其他程序占用的快捷键（显示文本）
pub fn failures() -> Vec<String> {
    FAILURES.lock().unwrap().iter().map(|(_, label)| label.clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(keys: &[&str]) -> Result<Chord> {
        Chord::parse(&keys.iter().map(|k| k.to_string()).collect::<Vec<_>>())
    }

    #[test]
    fn aliases_and_modifier_order_share_a_chord() {
        assert_eq!(
            parse(&["ctrl", "alt", "s"]).unwrap(),
            parse(&["lalt", "control", "S"]).unwrap()
        );
        assert_eq!(parse(&["Win", "a"]).unwrap(), parse(&["cmd", "A"]).unwrap());
        assert_eq!(parse(&["win", "shift", "a"]).unwrap(), Chord(META | SHIFT, 0));
        assert_eq!(parse(&["f1"]).unwrap(), Chord(0, 0x7A));
        assert_eq!(parse(&["rctrl", "ctrl", "f5"]).unwrap(), Chord(CTRL, 0x60));
    }

    #[test]
    fn invalid_chords_are_rejected() {
        assert!(parse(&["ctrl"]).is_err());
        assert!(parse(&[]).is_err());
        assert!(parse(&["ctrl", "s", "t"]).is_err());
        assert!(parse(&["ctrl", "nokey"]).is_err());
        assert!(parse(&["ctrl", "printscreen"]).is_err());
    }

    #[test]
    fn carbon_modifier_bits() {
        assert_eq!(carbon_mods(0), 0);
        assert_eq!(carbon_mods(META), 0x100);
        assert_eq!(carbon_mods(CTRL | ALT | SHIFT | META), 0x1000 | 0x800 | 0x200 | 0x100);
    }

    #[test]
    fn set_before_start_errors() {
        // 不注册任何真实热键：服务未启动时直接报错
        if STARTED.get().is_none() {
            assert!(set(vec![], true).is_err());
        }
    }

    /// 注册一个真实全局热键（Ctrl+Opt+Shift+Cmd+F19），需要主线程事件循环，
    /// 单元测试环境下无法验证投递；请在应用里手动测试。
    #[test]
    #[ignore = "registers a real global hotkey; needs the app's main run loop"]
    fn register_and_conflict() {
        start(|_| {});
        let c = Chord(ALT | CTRL | SHIFT | META, 0x50);
        set(vec![(c, "c".into())], true).unwrap();
        set(vec![], true).unwrap();
    }
}
