//! 合成输入与光标查询（CGEvent）。
//!
//! 所有合成事件的 CGEventSourceUserData（字段 42）都写成 MAGIC，
//! 鼠标钩子和录制用的事件 tap 靠它识别并放行我们自己发的事件。

use anyhow::{Result, bail};
use gesture_core::{KeySequenceEvent, TriggerButton};
use objc2_core_foundation::CGPoint;
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
    CGEventType, CGMouseButton,
};

use super::keys;
use crate::MouseState;

pub use super::keys::{key_name, parse_key};

/// 合成事件标记（CGEventField 42 = EventSourceUserData），对应 Windows 的 dwExtraInfo
pub const MAGIC: i64 = super::hook::MAGIC as i64;

pub fn cursor_pos() -> (i32, i32) {
    let p = CGEvent::new(None).map(|e| CGEvent::location(Some(&e))).unwrap_or_default();
    (p.x.round() as i32, p.y.round() as i32)
}

fn pressed(button: u32) -> bool {
    CGEventSource::button_state(CGEventSourceStateID::CombinedSessionState, CGMouseButton(button))
}

pub fn mouse_state() -> MouseState {
    let (x, y) = cursor_pos();
    MouseState {
        x,
        y,
        left: pressed(0),
        right: pressed(1),
        middle: pressed(2),
        x1: pressed(3),
        x2: pressed(4),
        wheel: super::hook::take_wheel(),
    }
}

/// 带 MAGIC 标记的事件源
fn source() -> Option<objc2_core_foundation::CFRetained<CGEventSource>> {
    let src = CGEventSource::new(CGEventSourceStateID::HIDSystemState)?;
    CGEventSource::set_user_data(Some(&src), MAGIC);
    Some(src)
}

fn post(event: &CGEvent) {
    CGEvent::set_integer_value_field(Some(event), CGEventField::EventSourceUserData, MAGIC);
    CGEvent::post(CGEventTapLocation::HIDEventTap, Some(event));
}

/// (按下类型, 抬起类型, 按键号)；其它键统一用 OtherMouse，X1/X2 为 3/4
fn mouse_kind(btn: TriggerButton) -> (CGEventType, CGEventType, u32) {
    match btn {
        TriggerButton::Right => (CGEventType::RightMouseDown, CGEventType::RightMouseUp, 1),
        TriggerButton::Middle => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, 2),
        TriggerButton::X1 => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, 3),
        TriggerButton::X2 => (CGEventType::OtherMouseDown, CGEventType::OtherMouseUp, 4),
    }
}

fn mouse_event(kind: CGEventType, button: u32, at: CGPoint) {
    let src = source();
    if let Some(e) = CGEvent::new_mouse_event(src.as_deref(), kind, at, CGMouseButton(button)) {
        CGEvent::set_integer_value_field(Some(&e), CGEventField::MouseEventButtonNumber, button as i64);
        CGEvent::set_integer_value_field(Some(&e), CGEventField::MouseEventClickState, 1);
        post(&e);
    }
}

fn here() -> CGPoint {
    let (x, y) = cursor_pos();
    CGPoint { x: x as f64, y: y as f64 }
}

/// 候选态直接松手时补发的真实点击
pub fn click(btn: TriggerButton) {
    let (down, up, n) = mouse_kind(btn);
    let at = here();
    mouse_event(down, n, at);
    mouse_event(up, n, at);
}

/// 只补发按下：边角单击接管的按键被拖动后交还给系统，抬起由真实输入完成
pub fn press(btn: TriggerButton) {
    let (down, _, n) = mouse_kind(btn);
    mouse_event(down, n, here());
}

/// 发一个键事件；flags 为事件发出后应有的修饰键状态
fn key_event(code: u32, down: bool, flags: u64) -> Result<()> {
    let src = source();
    let Some(e) = CGEvent::new_keyboard_event(src.as_deref(), code as u16, down) else {
        bail!("创建键盘事件失败");
    };
    set_key_flags(&e, code, CGEventFlags(flags));
    post(&e);
    Ok(())
}

fn set_key_flags(event: &CGEvent, code: u32, mut flags: CGEventFlags) {
    // 方向键自带 Fn 和数字键区标志，调度中心等系统快捷键依赖这些标志。
    // 只保留按键本身的标志，避免混入用户当前按住的修饰键。
    if matches!(code, 0x7B..=0x7E) {
        flags |= CGEvent::flags(Some(event))
            & (CGEventFlags::MaskSecondaryFn | CGEventFlags::MaskNumericPad);
    }
    CGEvent::set_flags(Some(event), flags);
}

/// 修饰键状态跟踪：按下/抬起修饰键后返回新的 flags
#[derive(Default)]
struct Flags {
    /// 按住的修饰键码
    held: Vec<u32>,
}

impl Flags {
    fn apply(&mut self, code: u32, down: bool) -> u64 {
        if keys::modifier(code).is_some() {
            self.held.retain(|&c| c != code);
            if down {
                self.held.push(code);
            }
        }
        self.held
            .iter()
            .filter_map(|&c| keys::modifier(c))
            .fold(0, |acc, m| acc | m.mask)
    }
}

/// 组合键：按顺序按下，逆序释放
pub fn send_hotkey(keys: &[String]) -> Result<()> {
    let _guard = super::hotkey::suppress_during_replay();
    if keys.is_empty() {
        bail!("快捷键为空");
    }
    let codes: Vec<u32> = keys
        .iter()
        .map(|k| parse_key(k).ok_or_else(|| anyhow::anyhow!("无法识别的按键: {k}")))
        .collect::<Result<_>>()?;

    let mut flags = Flags::default();
    for &c in &codes {
        key_event(c, true, flags.apply(c, true))?;
    }
    for &c in codes.iter().rev() {
        key_event(c, false, flags.apply(c, false))?;
    }
    Ok(())
}

/// 序列里每个事件相对上一个事件的等待：累计时刻，避免逐步睡眠的误差叠加
pub(crate) fn schedule(events: &[KeySequenceEvent]) -> Vec<u64> {
    let mut at = 0u64;
    events
        .iter()
        .map(|e| {
            at += u64::from(e.delay_ms);
            at
        })
        .collect()
}

pub fn replay_sequence(events: &[KeySequenceEvent]) -> Result<()> {
    let _guard = super::hotkey::suppress_during_replay();
    use std::time::{Duration, Instant};

    static PLAYING: std::sync::Mutex<()> = std::sync::Mutex::new(());
    let _playing = PLAYING.try_lock().map_err(|_| anyhow::anyhow!("快捷键序列正在回放"))?;
    let mut held = Vec::<u16>::new();
    let mut flags = Flags::default();
    let start = Instant::now();
    let result = (|| {
        for (event, at) in events.iter().zip(schedule(events)) {
            let due = start + Duration::from_millis(at);
            std::thread::sleep(due.saturating_duration_since(Instant::now()));
            let code = u32::from(event.vk);
            key_event(code, event.down, flags.apply(code, event.down))?;
            if event.down {
                held.push(event.vk);
            } else {
                held.retain(|&v| v != event.vk);
            }
        }
        Ok(())
    })();
    // 出错或序列没有释放的键，逆序补抬起，避免卡键
    for vk in held.into_iter().rev() {
        let code = u32::from(vk);
        let _ = key_event(code, false, flags.apply(code, false));
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ev(vk: u16, down: bool, delay_ms: u32) -> KeySequenceEvent {
        KeySequenceEvent { vk, scan: 0, extended: false, down, delay_ms, label: String::new() }
    }

    #[test]
    fn schedule_accumulates_delays() {
        let events = [ev(0, true, 0), ev(1, true, 70), ev(1, false, 20), ev(0, false, 30)];
        assert_eq!(schedule(&events), [0, 70, 90, 120]);
        assert!(schedule(&[]).is_empty());
    }

    #[test]
    fn modifier_flags_follow_press_and_release() {
        let mut f = Flags::default();
        let cmd = keys::parse_key("win").unwrap();
        let shift = keys::parse_key("shift").unwrap();
        let a = keys::parse_key("a").unwrap();
        assert_eq!(f.apply(cmd, true), keys::flags_for_bits(keys::META));
        assert_eq!(f.apply(shift, true), keys::flags_for_bits(keys::META | keys::SHIFT));
        assert_eq!(f.apply(a, true), keys::flags_for_bits(keys::META | keys::SHIFT));
        assert_eq!(f.apply(a, false), keys::flags_for_bits(keys::META | keys::SHIFT));
        assert_eq!(f.apply(shift, false), keys::flags_for_bits(keys::META));
        assert_eq!(f.apply(cmd, false), 0);
    }

    #[test]
    fn control_arrows_keep_native_flags_on_press_and_release() {
        let src = source();
        let ctrl = CGEventFlags::MaskControl;
        for name in ["left", "right", "down", "up", "a"] {
            let code = parse_key(name).unwrap();
            for down in [true, false] {
                let event = CGEvent::new_keyboard_event(src.as_deref(), code as u16, down).unwrap();
                let native = CGEvent::flags(Some(&event));
                CGEvent::set_flags(Some(&event), native | CGEventFlags::MaskShift);
                set_key_flags(&event, code, ctrl);
                let expected = if name == "a" {
                    ctrl
                } else {
                    ctrl | CGEventFlags::MaskSecondaryFn | CGEventFlags::MaskNumericPad
                };
                assert_eq!(CGEvent::flags(Some(&event)), expected, "{name} down={down}");
            }
        }
    }

    #[test]
    fn cursor_pos_is_readable() {
        // 只读查询，不注入任何事件
        let _ = cursor_pos();
    }

    /// 真实注入：在桌面上按 F19 后抬起（无副作用的键）。手动运行：
    /// cargo test -p gesture-platform -- --ignored send_f19
    #[test]
    #[ignore = "posts real keyboard events to the live desktop"]
    fn send_f19() {
        send_hotkey(&["f19".into()]).unwrap();
    }
}
