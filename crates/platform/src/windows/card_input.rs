#![allow(unsafe_op_in_unsafe_fn)]

use std::cell::RefCell;
use std::sync::mpsc;
use std::thread::{self, JoinHandle};

use anyhow::{Result, anyhow};
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::ClientToScreen;
use windows::Win32::System::Com::*;
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Ole::*;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Accessibility::*;
use windows::Win32::UI::HiDpi::*;
use windows::Win32::UI::Input::KeyboardAndMouse::{
    GetAsyncKeyState, VK_CONTROL, VK_ESCAPE, VK_LWIN, VK_MENU, VK_RWIN,
};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::Interface;

use super::Dismiss;

#[path = "card_selection.rs"]
pub mod selection;

pub fn foreground_token() -> u64 {
    crate::window::foreground_hwnd() as u64
}

pub fn selection_anchor() -> Option<(i32, i32, i32, i32)> {
    unsafe {
        let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
    let rect = selected_rect().or_else(|| caret_rect(HWND(foreground_token() as _)))?;
    (rect.bottom > rect.top && rect.right >= rect.left).then_some((
        rect.left,
        rect.top,
        rect.right.max(rect.left + 1),
        rect.bottom,
    ))
}

fn union(a: Option<RECT>, b: RECT) -> RECT {
    match a {
        None => b,
        Some(a) => RECT {
            left: a.left.min(b.left),
            top: a.top.min(b.top),
            right: a.right.max(b.right),
            bottom: a.bottom.max(b.bottom),
        },
    }
}

fn selected_rect() -> Option<RECT> {
    with_focused_element(|uia, mut element| unsafe {
        let walker = uia.ControlViewWalker().ok();
        for _ in 0..4 {
            if let Some(rect) = text_pattern_rect(&element) {
                return Some(rect);
            }
            element = walker.as_ref()?.GetParentElement(&element).ok()?;
        }
        None
    })
}

fn with_focused_element<T>(
    read: impl FnOnce(&IUIAutomation, IUIAutomationElement) -> Option<T>,
) -> Option<T> {
    unsafe {
        CoInitializeEx(None, COINIT_MULTITHREADED).ok().ok()?;
        struct Com;
        impl Drop for Com {
            fn drop(&mut self) {
                unsafe { CoUninitialize() }
            }
        }
        let _com = Com;
        let uia: IUIAutomation =
            CoCreateInstance(&CUIAutomation, None, CLSCTX_INPROC_SERVER).ok()?;
        read(&uia, uia.GetFocusedElement().ok()?)
    }
}

// Only read the focused control, never an ancestor's potentially unrelated selection.
fn focused_selection() -> Option<String> {
    with_focused_element(|_, element| unsafe {
        if element.CurrentIsPassword().ok()?.as_bool() {
            return None;
        }
        let pattern: IUIAutomationTextPattern =
            element.GetCurrentPattern(UIA_TextPatternId).ok()?.cast().ok()?;
        let ranges = pattern.GetSelection().ok()?;
        if ranges.Length().ok()? != 1 {
            return None;
        }
        let text = ranges.GetElement(0).ok()?.GetText(256 * 1024 + 1).ok()?.to_string();
        (!text.trim().is_empty()).then_some(text)
    })
}

unsafe fn text_pattern_rect(el: &IUIAutomationElement) -> Option<RECT> {
    let unk = el.GetCurrentPattern(UIA_TextPatternId).ok()?;
    let tp: IUIAutomationTextPattern = unk.cast().ok()?;
    let ranges = tp.GetSelection().ok()?;
    let n = ranges.Length().ok()?;
    let mut acc: Option<RECT> = None;
    for i in 0..n {
        let Ok(range) = ranges.GetElement(i) else {
            continue;
        };
        let Ok(sa) = range.GetBoundingRectangles() else {
            continue;
        };
        if sa.is_null() {
            continue;
        }
        for q in read_f64_array(sa).chunks_exact(4) {
            if q[3] <= 0.0 {
                continue;
            }
            let r = RECT {
                left: q[0].round() as i32,
                top: q[1].round() as i32,
                right: (q[0] + q[2]).round() as i32,
                bottom: (q[1] + q[3]).round() as i32,
            };
            acc = Some(union(acc, r));
        }
        let _ = SafeArrayDestroy(sa);
    }
    acc
}

unsafe fn read_f64_array(sa: *mut SAFEARRAY) -> Vec<f64> {
    let (Ok(lb), Ok(ub)) = (SafeArrayGetLBound(sa, 1), SafeArrayGetUBound(sa, 1)) else {
        return Vec::new();
    };
    if ub < lb {
        return Vec::new();
    }
    let mut p = std::ptr::null_mut();
    if SafeArrayAccessData(sa, &mut p).is_err() || p.is_null() {
        return Vec::new();
    }
    let v = std::slice::from_raw_parts(p as *const f64, (ub - lb + 1) as usize).to_vec();
    let _ = SafeArrayUnaccessData(sa);
    v
}

/// 系统插入符位置（Chrome 等自绘控件通常没有）
fn caret_rect(fg: HWND) -> Option<RECT> {
    unsafe {
        let tid = GetWindowThreadProcessId(fg, None);
        let mut gti = GUITHREADINFO {
            cbSize: std::mem::size_of::<GUITHREADINFO>() as u32,
            ..Default::default()
        };
        GetGUIThreadInfo(tid, &mut gti).ok()?;
        if gti.hwndCaret.0.is_null() {
            return None;
        }
        let r = gti.rcCaret;
        if r.bottom <= r.top {
            return None;
        }
        let mut a = POINT {
            x: r.left,
            y: r.top,
        };
        let mut b = POINT {
            x: r.right,
            y: r.bottom,
        };
        let _ = ClientToScreen(gti.hwndCaret, &mut a);
        let _ = ClientToScreen(gti.hwndCaret, &mut b);
        log::debug!("caret rect {:?}", (a.x, a.y, b.x, b.y));
        Some(RECT {
            left: a.x,
            top: a.y,
            right: b.x.max(a.x + 1),
            bottom: b.y,
        })
    }
}

type Observer = Box<dyn Fn(Dismiss) -> bool>;

thread_local! {
    static OBSERVER: RefCell<Option<Observer>> = const { RefCell::new(None) };
}

pub struct Watch {
    id: u32,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        unsafe {
            let _ = PostThreadMessageW(self.id, WM_QUIT, WPARAM(0), LPARAM(0));
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub fn watch_dismiss(observer: impl Fn(Dismiss) -> bool + Send + 'static) -> Result<Watch> {
    let (send, receive) = mpsc::sync_channel(1);
    let thread = thread::Builder::new()
        .name("card-input".into())
        .spawn(move || unsafe {
            let _ = SetThreadDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
            let mut message = MSG::default();
            let _ = PeekMessageW(&mut message, None, 0, 0, PM_NOREMOVE);
            OBSERVER.with(|slot| slot.replace(Some(Box::new(observer))));
            let module = GetModuleHandleW(None)
                .ok()
                .map(|handle| HINSTANCE(handle.0));
            let keyboard = SetWindowsHookExW(WH_KEYBOARD_LL, Some(on_key), module, 0).ok();
            let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(on_mouse), module, 0).ok();
            let id = (keyboard.is_some() || mouse.is_some()).then(|| GetCurrentThreadId());
            if send.send(id).is_ok() && id.is_some() {
                while GetMessageW(&mut message, None, 0, 0).0 > 0 {
                    DispatchMessageW(&message);
                }
            }
            for hook in [keyboard, mouse].into_iter().flatten() {
                let _ = UnhookWindowsHookEx(hook);
            }
        })?;
    let id = receive.recv()?.ok_or_else(|| anyhow!("无法观察卡片输入"))?;
    Ok(Watch {
        id,
        thread: Some(thread),
    })
}

fn notify(event: Dismiss) -> bool {
    std::panic::catch_unwind(|| {
        OBSERVER.with(|slot| {
            slot.borrow()
                .as_ref()
                .is_some_and(|observer| observer(event))
        })
    })
    .unwrap_or(false)
}

unsafe extern "system" fn on_key(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 && matches!(wparam.0 as u32, WM_KEYDOWN | WM_SYSKEYDOWN) {
        let key = unsafe { &*(lparam.0 as *const KBDLLHOOKSTRUCT) };
        let physical = key.flags.0 & LLKHF_INJECTED.0 == 0;
        if key.vkCode == u32::from(VK_ESCAPE.0) && physical {
            notify(Dismiss::Escape);
        } else if let Some(digit) = choice_digit(key.vkCode)
            && physical
            && !modifier_held()
            && notify(Dismiss::Choice(digit))
        {
            return LRESULT(1);
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}

/// 主键盘或小键盘上的 1-9
fn choice_digit(vk: u32) -> Option<u8> {
    match vk {
        0x31..=0x39 => Some((vk - 0x30) as u8),
        0x61..=0x69 => Some((vk - 0x60) as u8),
        _ => None,
    }
}

fn modifier_held() -> bool {
    [VK_CONTROL, VK_MENU, VK_LWIN, VK_RWIN]
        .iter()
        .any(|key| unsafe { GetAsyncKeyState(i32::from(key.0)) } < 0)
}

unsafe extern "system" fn on_mouse(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
    if code == HC_ACTION as i32 {
        let mouse = unsafe { &*(lparam.0 as *const MSLLHOOKSTRUCT) };
        match wparam.0 as u32 {
            WM_LBUTTONDOWN | WM_RBUTTONDOWN | WM_MBUTTONDOWN | WM_XBUTTONDOWN => {
                notify(Dismiss::MouseDown(mouse.pt.x, mouse.pt.y));
            }
            WM_MOUSEWHEEL => {
                let delta = (mouse.mouseData >> 16) as i16;
                if delta != 0 && notify(Dismiss::Wheel(mouse.pt.x, mouse.pt.y, i32::from(delta))) {
                    return LRESULT(1);
                }
            }
            _ => {}
        }
    }
    unsafe { CallNextHookEx(None, code, wparam, lparam) }
}
