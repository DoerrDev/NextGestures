use super::*;
use anyhow::{Result, ensure};
use windows::Win32::Foundation::{HWND, LPARAM, RECT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::UI::HiDpi::{GetDpiForMonitor, MDT_EFFECTIVE_DPI};
use windows::Win32::UI::WindowsAndMessaging::*;
use windows::core::{BOOL, w};

#[path = "win_elements.rs"]
mod components;

fn to_rect(r: RECT) -> Option<Rect> {
    Rect::from_edges(r.left, r.top, r.right, r.bottom)
}

fn to_win(r: Rect) -> RECT {
    RECT {
        left: r.x,
        top: r.y,
        right: r.right(),
        bottom: r.bottom(),
    }
}

fn intersection(a: RECT, b: RECT) -> Option<RECT> {
    Some(to_win(to_rect(a)?.intersection(to_rect(b)?)?))
}

fn selection_region(r: RECT) -> Option<Rect> {
    to_rect(r).filter(|rect| rect.w >= 16 && rect.h >= 16)
}

pub fn monitors() -> Result<Vec<Monitor>> {
    unsafe extern "system" fn visit(handle: HMONITOR, _: HDC, _: *mut RECT, data: LPARAM) -> BOOL {
        let monitors = unsafe { &mut *(data.0 as *mut Vec<Monitor>) };
        let mut info = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        if unsafe { GetMonitorInfoW(handle, &mut info) }.as_bool()
            && let Some(bounds) = to_rect(info.rcMonitor)
        {
            let (mut dx, mut dy) = (96, 96);
            let _ = unsafe { GetDpiForMonitor(handle, MDT_EFFECTIVE_DPI, &mut dx, &mut dy) };
            monitors.push(Monitor {
                id: monitors.len() as u32,
                bounds,
                work: to_rect(info.rcWork).unwrap_or(bounds),
                pixel_per_unit: 1.0,
                css_scale: f64::from(dx) / 96.0,
            });
        }
        true.into()
    }
    let mut monitors = Vec::new();
    ensure!(
        unsafe {
            EnumDisplayMonitors(
                None,
                None,
                Some(visit),
                LPARAM((&mut monitors as *mut Vec<Monitor>) as isize),
            )
        }
        .as_bool(),
        "无法枚举显示器"
    );
    Ok(monitors)
}

pub fn windows() -> Vec<WindowBounds> {
    unsafe extern "system" fn collect(hwnd: HWND, data: LPARAM) -> BOOL {
        let windows = unsafe { &mut *(data.0 as *mut Vec<WindowBounds>) };
        if let Some(rect) = window_bounds(hwnd).and_then(selection_region) {
            let mut pid = 0;
            unsafe {
                GetWindowThreadProcessId(hwnd, Some(&mut pid));
            }
            windows.push(WindowBounds {
                id: hwnd.0 as usize,
                rect,
                pid,
            });
        }
        true.into()
    }
    let mut found = Vec::new();
    let _ = unsafe {
        EnumWindows(
            Some(collect),
            LPARAM((&mut found as *mut Vec<WindowBounds>) as isize),
        )
    };
    found
}

pub fn elements(window: WindowBounds) -> Vec<Element> {
    components::request(window.id, to_win(window.rect))
        .and_then(|rx| rx.recv().ok())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|c| {
            Some(Element {
                rect: to_rect(c.bounds)?,
                priority: c.priority,
            })
        })
        .collect()
}

pub fn capture(monitor: Monitor) -> Result<Frame> {
    let Rect { x, y, w, h } = monitor.bounds;
    let count = validate_image(w, h)?;
    unsafe {
        let screen = GetDC(None);
        ensure!(!screen.is_invalid(), "无法读取桌面");
        let dc = CreateCompatibleDC(Some(screen));
        let result = (|| {
            ensure!(!dc.is_invalid(), "无法创建截图缓冲");
            let mut pixels = std::ptr::null_mut();
            let info = BITMAPINFO {
                bmiHeader: BITMAPINFOHEADER {
                    biSize: size_of::<BITMAPINFOHEADER>() as u32,
                    biWidth: w as i32,
                    biHeight: -(h as i32),
                    biPlanes: 1,
                    biBitCount: 32,
                    ..Default::default()
                },
                ..Default::default()
            };
            let bitmap = CreateDIBSection(Some(dc), &info, DIB_RGB_COLORS, &mut pixels, None, 0)?;
            let old = SelectObject(dc, bitmap.into());
            let result = BitBlt(
                dc,
                0,
                0,
                w as i32,
                h as i32,
                Some(screen),
                x,
                y,
                // With DWM the screen DC already includes layered windows. CAPTUREBLT only adds
                // a slower capture path that also hides the cursor for a moment, making it flicker.
                SRCCOPY,
            );
            let _ = GdiFlush();
            let frame = result.map(|_| {
                let mut rgba = std::slice::from_raw_parts(pixels.cast::<u8>(), count).to_vec();
                for pixel in rgba.as_chunks_mut::<4>().0 {
                    pixel.swap(0, 2);
                    pixel[3] = 255;
                }
                Frame { rgba, w, h }
            });
            SelectObject(dc, old);
            let _ = DeleteObject(bitmap.into());
            Ok(frame?)
        })();
        if !dc.is_invalid() {
            let _ = DeleteDC(dc);
        }
        ReleaseDC(None, screen);
        result
    }
}

fn window_bounds(hwnd: HWND) -> Option<RECT> {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
        // Layered, non-activating tool windows include desktop overlays whose
        // click-through behavior comes from hit testing instead of the style bit.
        let overlay = (WS_EX_LAYERED | WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW).0;
        if style & WS_EX_TRANSPARENT.0 != 0 || style & overlay == overlay {
            return None;
        }
        let mut class = [0_u16; 64];
        let length = GetClassNameW(hwnd, &mut class) as usize;
        // Treat the desktop and taskbar as monitor fallback, not capture targets.
        if [
            w!("Progman"),
            w!("WorkerW"),
            w!("Shell_TrayWnd"),
            w!("Shell_SecondaryTrayWnd"),
        ]
        .iter()
        .any(|name| name.as_wide() == &class[..length])
        {
            return None;
        }
        let mut cloaked = 0_u32;
        let _ = DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            (&mut cloaked as *mut u32).cast(),
            size_of::<u32>() as u32,
        );
        if cloaked != 0 {
            return None;
        }
        // DWM reports visible physical bounds without invisible resize margins.
        let mut rect = RECT::default();
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            (&mut rect as *mut RECT).cast(),
            size_of::<RECT>() as u32,
        )
        .is_err()
        {
            GetWindowRect(hwnd, &mut rect).ok()?;
        }
        Some(rect)
    }
}
