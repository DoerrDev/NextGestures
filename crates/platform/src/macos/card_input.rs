use std::ffi::c_void;
use std::ptr::NonNull;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc;
use std::thread::{self, JoinHandle};
use std::time::{Duration, Instant};

use anyhow::{Result, anyhow, ensure};
use objc2_application_services::{AXError, AXUIElement, AXValue, AXValueType};
use objc2_core_foundation::{
    CFMachPort, CFRetained, CFRunLoop, CFString, CFType, CGRect, kCFRunLoopDefaultMode,
};
use objc2_core_graphics::{
    CGEvent, CGEventField, CGEventFlags, CGEventSource, CGEventSourceStateID, CGEventTapLocation,
    CGEventTapOptions, CGEventTapPlacement, CGEventTapProxy, CGEventType,
};

use crate::macos::{clipboard, hook::MAGIC, permissions, window};

use super::Dismiss;

pub fn foreground_token() -> u64 {
    let pid = window::foreground_hwnd();
    let number = window::on_screen_windows()
        .into_iter()
        .find(|window| window.pid as usize == pid && window.layer == 0 && window.alpha > 0.0)
        .map_or(0, |window| window.number as u32);
    ((pid as u64) << 32) | u64::from(number)
}

pub fn selection_anchor() -> Option<(i32, i32, i32, i32)> {
    if !permissions::accessibility_trusted() {
        return None;
    }
    fn attribute(element: &AXUIElement, name: &str) -> Option<CFRetained<CFType>> {
        let mut value = std::ptr::null();
        let error = unsafe {
            element.copy_attribute_value(&CFString::from_str(name), NonNull::from(&mut value))
        };
        (error == AXError::Success).then_some(())?;
        NonNull::new(value.cast_mut()).map(|value| unsafe { CFRetained::from_raw(value) })
    }

    let system = unsafe { AXUIElement::new_system_wide() };
    let focused = attribute(&system, "AXFocusedUIElement")?
        .downcast::<AXUIElement>()
        .ok()?;
    // A zero-length AXSelectedTextRange describes the caret.
    let range = attribute(&focused, "AXSelectedTextRange")?;
    let mut value = std::ptr::null();
    let error = unsafe {
        focused.copy_parameterized_attribute_value(
            &CFString::from_str("AXBoundsForRange"),
            &range,
            NonNull::from(&mut value),
        )
    };
    (error == AXError::Success).then_some(())?;
    let value = unsafe { CFRetained::from_raw(NonNull::new(value.cast_mut())?) };
    let value = value.downcast::<AXValue>().ok()?;
    let mut rect = CGRect::ZERO;
    let valid = unsafe { value.value(AXValueType::CGRect, NonNull::from(&mut rect).cast()) };
    if !valid
        || rect.size.width < 0.0
        || rect.size.height <= 0.0
        || [
            rect.origin.x,
            rect.origin.y,
            rect.size.width,
            rect.size.height,
        ]
        .iter()
        .any(|n| !n.is_finite())
    {
        return None;
    }
    let x = rect.origin.x.floor() as i32;
    Some((
        x,
        rect.origin.y.floor() as i32,
        ((rect.origin.x + rect.size.width).ceil() as i32).max(x.saturating_add(1)),
        (rect.origin.y + rect.size.height).ceil() as i32,
    ))
}

pub mod selection {
    use super::*;

    #[derive(Clone, Copy)]
    pub struct Target(u64);

    impl Target {
        pub fn current() -> Option<Self> {
            let foreground = foreground_token();
            (foreground >> 32 != 0).then_some(Self(foreground))
        }

        pub fn is_current(self) -> bool {
            self.0 == foreground_token()
        }

        pub fn writable_range(self) -> Option<usize> {
            // AX text ranges are optional. Re-read the selected text before pasting.
            self.is_current().then_some(0)
        }
    }

    pub fn clipboard_owner() -> Result<usize> {
        Ok(0)
    }

    fn modifiers_released() -> bool {
        const MODIFIERS: CGEventFlags = CGEventFlags::MaskShift
            .union(CGEventFlags::MaskControl)
            .union(CGEventFlags::MaskAlternate)
            .union(CGEventFlags::MaskCommand);
        let deadline = Instant::now() + Duration::from_millis(700);
        loop {
            let flags = CGEventSource::flags_state(CGEventSourceStateID::CombinedSessionState);
            if !flags.intersects(MODIFIERS) {
                return true;
            }
            if Instant::now() >= deadline {
                return false;
            }
            thread::sleep(Duration::from_millis(15));
        }
    }

    pub fn selected_text(target: Target) -> Option<String> {
        clipboard::auto_selection(|| {
            if !modifiers_released() || !target.is_current() {
                return None;
            }
            clipboard::copy_selection_while(|| target.is_current()).ok()
        })
    }

    pub fn capture(_owner: usize, target: Target) -> Result<String> {
        ensure!(
            modifiers_released() && target.is_current(),
            "选区所在窗口已切换或修饰键仍按下"
        );
        let text = clipboard::read_selection_while(|| target.is_current())?;
        ensure!(!text.trim().is_empty(), crate::card_input::EmptySelection);
        Ok(text)
    }

    pub fn replace(
        owner: usize,
        target: Target,
        original: &str,
        result: &str,
        active: impl Fn() -> bool,
    ) -> Result<bool> {
        if !active() || capture(owner, target).as_deref().ok() != Some(original) || !active() {
            return Ok(false);
        }
        let pasted =
            clipboard::replace_selection_while(result, || active() && target.is_current())?;
        Ok(pasted && capture(owner, target).as_deref().ok() != Some(original))
    }

    pub fn copy_result(_owner: usize, text: &str) -> Result<()> {
        clipboard::set_text(text)
    }

    /// 把文字留在剪贴板里，再向原窗口发送 Cmd+V；原窗口已不在前台时只复制，返回 false
    pub fn paste_result(_owner: usize, target: Target, text: &str) -> Result<bool> {
        clipboard::set_text(text)?;
        if !modifiers_released() || !target.is_current() {
            return Ok(false);
        }
        clipboard::send_paste()?;
        Ok(true)
    }
}

struct Observer {
    notify: Box<dyn Fn(Dismiss) -> bool + Send>,
    tap: *const CFMachPort,
}

pub struct Watch {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub fn watch_dismiss(observer: impl Fn(Dismiss) -> bool + Send + 'static) -> Result<Watch> {
    let (send, receive) = mpsc::sync_channel(1);
    let stop = Arc::new(AtomicBool::new(false));
    let worker_stop = stop.clone();
    let thread = thread::Builder::new()
        .name("card-input".into())
        .spawn(move || {
            let mut observer = Observer {
                notify: Box::new(observer),
                tap: std::ptr::null(),
            };
            let mask = (1 << CGEventType::KeyDown.0)
                | (1 << CGEventType::LeftMouseDown.0)
                | (1 << CGEventType::RightMouseDown.0)
                | (1 << CGEventType::OtherMouseDown.0);
            let tap = unsafe {
                CGEvent::tap_create(
                    CGEventTapLocation::SessionEventTap,
                    CGEventTapPlacement::HeadInsertEventTap,
                    CGEventTapOptions::ListenOnly,
                    mask,
                    Some(on_event),
                    NonNull::from(&mut observer).cast().as_ptr(),
                )
            };
            let context = tap.and_then(|tap| {
                let source = CFMachPort::new_run_loop_source(None, Some(&tap), 0)?;
                let run_loop = CFRunLoop::current()?;
                Some((tap, source, run_loop))
            });
            let Some((tap, source, run_loop)) = context else {
                let _ = send.send(false);
                return;
            };
            observer.tap = &*tap;
            let mode = unsafe { kCFRunLoopDefaultMode };
            run_loop.add_source(Some(&source), mode);
            CGEvent::tap_enable(&tap, true);
            if send.send(true).is_ok() {
                while !worker_stop.load(Ordering::Acquire) {
                    CFRunLoop::run_in_mode(mode, 0.05, false);
                }
            }
            CGEvent::tap_enable(&tap, false);
            run_loop.remove_source(Some(&source), mode);
        })?;
    if !receive.recv()? {
        return Err(anyhow!("缺少卡片全局输入监控权限"));
    }
    Ok(Watch {
        stop,
        thread: Some(thread),
    })
}

unsafe extern "C-unwind" fn on_event(
    _proxy: CGEventTapProxy,
    kind: CGEventType,
    event: NonNull<CGEvent>,
    context: *mut c_void,
) -> *mut CGEvent {
    let observer = unsafe { &*context.cast::<Observer>() };
    if matches!(
        kind,
        CGEventType::TapDisabledByTimeout | CGEventType::TapDisabledByUserInput
    ) {
        if let Some(tap) = unsafe { observer.tap.as_ref() } {
            CGEvent::tap_enable(tap, true);
        }
        return event.as_ptr();
    }
    let value = unsafe { event.as_ref() };
    if CGEvent::integer_value_field(Some(value), CGEventField::EventSourceUserData) == MAGIC as i64
    {
        return event.as_ptr();
    }
    let notification = match kind {
        CGEventType::KeyDown
            if CGEvent::integer_value_field(Some(value), CGEventField::KeyboardEventKeycode)
                == 53
                && CGEvent::integer_value_field(
                    Some(value),
                    CGEventField::KeyboardEventAutorepeat,
                ) == 0
                && CGEvent::integer_value_field(
                    Some(value),
                    CGEventField::EventSourceUnixProcessID,
                ) == 0 =>
        {
            Some(Dismiss::Escape)
        }
        CGEventType::LeftMouseDown | CGEventType::RightMouseDown | CGEventType::OtherMouseDown => {
            let point = CGEvent::location(Some(value));
            Some(Dismiss::MouseDown(
                point.x.round() as i32,
                point.y.round() as i32,
            ))
        }
        _ => None,
    };
    if let Some(notification) = notification {
        let _ = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            (observer.notify)(notification)
        }));
    }
    event.as_ptr()
}
