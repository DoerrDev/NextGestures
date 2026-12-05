//! 按键序列录制：事件 tap 吞键并记录按下/抬起与间隔，只在本应用在前台时录制。
//! owner 参数在 macOS 上不用（Windows 为窗口句柄），改为检查前台应用是否是本进程。

use std::sync::{Arc, Mutex, mpsc};
use std::thread::{self, JoinHandle};
use std::time::Instant;

use anyhow::{Result, anyhow, bail};
use gesture_core::KeySequenceEvent;
use objc2_app_kit::NSWorkspace;
use objc2_core_graphics::{CGEvent, CGEventSource, CGEventSourceStateID, CGEventType};

use super::{Stopper, key_of, run_tap};
use crate::macos::keys;

struct Session {
    id: String,
    stopper: Arc<Stopper>,
    thread: JoinHandle<Vec<KeySequenceEvent>>,
}

static ACTIVE: Mutex<Option<Session>> = Mutex::new(None);

/// 本应用是否在前台
fn is_frontmost() -> bool {
    NSWorkspace::sharedWorkspace()
        .frontmostApplication()
        .is_some_and(|app| app.processIdentifier() as u32 == std::process::id())
}

pub fn begin(
    id: String,
    _owner: usize,
    on_event: impl Fn(KeySequenceEvent) + Send + 'static,
) -> Result<()> {
    if !is_frontmost() {
        bail!("请在设置窗口中开始录制");
    }
    let mut active = ACTIVE.lock().unwrap();
    if active.is_some() {
        bail!("快捷键序列正在录制");
    }
    let (ready, result) = mpsc::sync_channel(1);
    let thread = thread::Builder::new()
        .name("key-sequence-recorder".into())
        .spawn(move || run(ready, on_event))?;
    let stopper = result.recv()??;
    *active = Some(Session { id, stopper, thread });
    Ok(())
}

pub fn stop(id: &str) -> Result<Vec<KeySequenceEvent>> {
    let session = end(Some(id)).ok_or_else(|| anyhow!("快捷键序列录制已结束"))?;
    session.thread.join().map_err(|_| anyhow!("快捷键序列录制异常结束"))
}

pub fn cancel(id: Option<&str>) {
    drop(end(id));
}

fn end(id: Option<&str>) -> Option<Session> {
    let mut active = ACTIVE.lock().unwrap();
    if id.is_some_and(|id| active.as_ref().is_none_or(|session| session.id != id)) {
        return None;
    }
    let session = active.take()?;
    session.stopper.stop();
    Some(session)
}

fn run(
    ready: mpsc::SyncSender<Result<Arc<Stopper>>>,
    on_event: impl Fn(KeySequenceEvent),
) -> Vec<KeySequenceEvent> {
    let mut capture = Capture::default();
    // 录制开始前就按着的键：它们的抬起不记录、也不吞
    let state = CGEventSourceStateID::HIDSystemState;
    capture.already_down = (0u16..128).filter(|&c| CGEventSource::key_state(state, c)).collect();
    let mut handler = |kind: CGEventType, ev: &CGEvent, _: &Stopper| {
        let Some((code, down)) = key_of(kind, ev) else {
            return false;
        };
        if !is_frontmost() {
            return false;
        }
        let event = physical_key(code, down);
        let index = capture.events.len();
        let swallow = capture.record(event, Instant::now());
        if index < capture.events.len() {
            on_event(capture.events[index].clone());
        }
        swallow
    };
    run_tap(&mut handler, |res| {
        let _ = ready.send(res);
    });
    capture.finish(Instant::now())
}

fn physical_key(code: u32, down: bool) -> KeySequenceEvent {
    let label = if let Some(m) = keys::modifier(code) {
        m.name.to_string()
    } else if let Some(n) = keys::numpad_label(code) {
        n.to_string()
    } else {
        super::key_name(code).unwrap_or_else(|| format!("Key {code:02X}"))
    };
    KeySequenceEvent { vk: code as u16, scan: 0, extended: false, down, delay_ms: 0, label }
}

#[derive(Default)]
struct Capture {
    events: Vec<KeySequenceEvent>,
    already_down: Vec<u16>,
    // Indexes of the press events for the keys still held.
    held: Vec<usize>,
    start: Option<Instant>,
    last_ms: u32,
}

impl Capture {
    fn record(&mut self, event: KeySequenceEvent, now: Instant) -> bool {
        if let Some(index) = self.already_down.iter().position(|&vk| vk == event.vk) {
            if !event.down {
                self.already_down.swap_remove(index);
            }
            return false;
        }
        let held = self.held.iter().position(|&i| self.events[i].vk == event.vk);
        match (event.down, held) {
            (true, Some(_)) => return true, // 长按自动重复不算新按下
            (true, None) => self.held.push(self.events.len()),
            (false, Some(i)) => {
                self.held.remove(i);
            }
            (false, None) => return false, // 录制开始前按下的键
        }
        self.push(event, now);
        true
    }

    fn push(&mut self, mut event: KeySequenceEvent, now: Instant) {
        let start = *self.start.get_or_insert(now);
        let elapsed =
            now.saturating_duration_since(start).as_millis().min(u32::MAX as u128) as u32;
        event.delay_ms = elapsed.saturating_sub(self.last_ms);
        self.last_ms = elapsed;
        self.events.push(event);
    }

    fn finish(mut self, now: Instant) -> Vec<KeySequenceEvent> {
        while let Some(i) = self.held.pop() {
            let mut release = self.events[i].clone();
            release.down = false;
            self.push(release, now);
        }
        self.events
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    #[test]
    fn keeps_overlap_and_timing_and_releases_keys_still_held_at_stop() {
        let (lcmd, a, b) = (0x37u16, 0x00u16, 0x0Bu16);
        let mut capture = Capture::default();
        let start = Instant::now();
        let mut key = |ms, vk: u16, down| {
            capture.record(
                KeySequenceEvent {
                    vk,
                    scan: 0,
                    extended: false,
                    down,
                    delay_ms: 0,
                    label: String::new(),
                },
                start + Duration::from_millis(ms),
            )
        };
        assert!(!key(0, a, false));
        assert!(key(10, lcmd, true));
        assert!(key(30, a, true));
        assert!(key(50, a, true));
        assert!(key(70, a, false));
        assert!(key(500, b, true));
        let events = capture.finish(start + Duration::from_millis(600));
        assert_eq!(
            events.iter().map(|e| (e.vk, e.down, e.delay_ms)).collect::<Vec<_>>(),
            [
                (lcmd, true, 0),
                (a, true, 20),
                (a, false, 40),
                (b, true, 430),
                (b, false, 100),
                (lcmd, false, 0)
            ],
        );
    }

    #[test]
    fn keys_already_down_are_ignored_until_released() {
        let mut capture = Capture { already_down: vec![0x38], ..Default::default() };
        let now = Instant::now();
        assert!(!capture.record(physical_key(0x38, false), now));
        assert!(capture.record(physical_key(0x38, true), now));
    }

    #[test]
    fn labels() {
        assert_eq!(physical_key(0x37, true).label, "win");
        assert_eq!(physical_key(0x3E, true).label, "ctrl");
        assert_eq!(physical_key(0x52, true).label, "num 0");
        assert_eq!(physical_key(0x7A, true).label, "f1");
        assert_eq!(physical_key(0x66, true).label, "Key 66");
    }
}
