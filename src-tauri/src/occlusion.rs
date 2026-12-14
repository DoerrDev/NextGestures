//! 判断设置窗口是否被其它窗口完全挡住（仅 Windows）。
//!
//! WebView2 嵌在我们自己的窗口里时不做遮挡检测：窗口被别的程序整个盖住，
//! 页面仍按可见处理，rAF 和 SVG 动画照常每帧重绘（实测设置页常驻后台时吃掉 30%~70% 的一个核）。
//! 这里按 Chromium 的 native window occlusion 规则粗算一遍，结果经 `main:visibility` 通知前端暂停动画。
//! 任何一步拿不到信息都按「未遮挡」处理，最坏也只是维持原来的行为。

use std::ffi::c_void;

use windows::Win32::Foundation::{COLORREF, HWND, RECT};
use windows::Win32::Graphics::Dwm::{
    DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS, DwmGetWindowAttribute,
};
use windows::Win32::Graphics::Gdi::{
    CombineRgn, CreateRectRgn, DeleteObject, GetMonitorInfoW, GetWindowRgnBox, HRGN,
    MONITOR_DEFAULTTONEAREST, MONITORINFO, MonitorFromWindow, NULLREGION, RGN_DIFF, RGN_ERROR,
};
use windows::Win32::UI::WindowsAndMessaging::{
    GW_HWNDPREV, GWL_EXSTYLE, GetForegroundWindow, GetLayeredWindowAttributes, GetWindow,
    GetWindowLongPtrW, IsIconic, IsWindowVisible, LAYERED_WINDOW_ATTRIBUTES_FLAGS, LWA_ALPHA,
    LWA_COLORKEY, WS_EX_LAYERED, WS_EX_TRANSPARENT,
};

/// 上方窗口最多看这么多个，防止异常的 Z 序链表让检查失控
const MAX_WINDOWS_ABOVE: usize = 4096;

/// 窗口当前是否能被看到：可见、未最小化、且没有被上方的不透明窗口完全盖住
pub fn is_shown(hwnd: HWND) -> bool {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return false;
        }
        if GetForegroundWindow() == hwnd {
            return true;
        }
    }
    !fully_covered(hwnd)
}

fn fully_covered(hwnd: HWND) -> bool {
    let Some(mine) = visible_rect(hwnd) else {
        return false;
    };
    let Some(mine) = clip_to_monitor(hwnd, mine) else {
        return false;
    };
    let Some(remaining) = Region::new(&mine) else {
        return false;
    };
    let mut above = hwnd;
    for _ in 0..MAX_WINDOWS_ABOVE {
        above = match unsafe { GetWindow(above, GW_HWNDPREV) } {
            Ok(h) if !h.is_invalid() => h,
            _ => return false,
        };
        let Some(rect) = occluding_rect(above) else {
            continue;
        };
        let Some(cover) = Region::new(&rect) else {
            return false;
        };
        match remaining.subtract(&cover) {
            Some(true) => return true,
            Some(false) => {}
            None => return false,
        }
    }
    false
}

/// 上方窗口能挡住的矩形；透明、隐藏、最小化、被 cloak（其它虚拟桌面、UWP 挂起）的窗口不算
fn occluding_rect(hwnd: HWND) -> Option<RECT> {
    unsafe {
        if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
            return None;
        }
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
        if ex & WS_EX_TRANSPARENT.0 != 0 {
            return None;
        }
        // 分层窗口只有设成整窗不透明（alpha=255 且无色键）才算；逐像素 alpha 的（比如手势轨迹层）不算
        if ex & WS_EX_LAYERED.0 != 0 {
            let mut key = COLORREF(0);
            let mut alpha = 0u8;
            let mut flags = LAYERED_WINDOW_ATTRIBUTES_FLAGS(0);
            GetLayeredWindowAttributes(hwnd, Some(&mut key), Some(&mut alpha), Some(&mut flags))
                .ok()?;
            if flags.0 & LWA_COLORKEY.0 != 0 || flags.0 & LWA_ALPHA.0 == 0 || alpha != 255 {
                return None;
            }
        }
        let mut cloaked = 0u32;
        if DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            &mut cloaked as *mut u32 as *mut c_void,
            4,
        )
        .is_ok()
            && cloaked != 0
        {
            return None;
        }
        // 设了异形区域的窗口形状不规则，保守起见不算
        let mut rgn_box = RECT::default();
        if GetWindowRgnBox(hwnd, &mut rgn_box) != RGN_ERROR {
            return None;
        }
    }
    visible_rect(hwnd)
}

/// DWM 实际画出来的边框范围，不含 Win10 看不见的缩放边框
fn visible_rect(hwnd: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            &mut rect as *mut RECT as *mut c_void,
            size_of::<RECT>() as u32,
        )
        .ok()?;
    }
    (rect.right > rect.left && rect.bottom > rect.top).then_some(rect)
}

fn clip_to_monitor(hwnd: HWND, rect: RECT) -> Option<RECT> {
    let mut info = MONITORINFO {
        cbSize: size_of::<MONITORINFO>() as u32,
        ..Default::default()
    };
    unsafe {
        let monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        if !GetMonitorInfoW(monitor, &mut info).as_bool() {
            return Some(rect);
        }
    }
    let m = info.rcMonitor;
    let clipped = RECT {
        left: rect.left.max(m.left),
        top: rect.top.max(m.top),
        right: rect.right.min(m.right),
        bottom: rect.bottom.min(m.bottom),
    };
    // 窗口跨多屏或完全在屏外时不裁剪，只算自身矩形
    if clipped.right > clipped.left && clipped.bottom > clipped.top {
        Some(clipped)
    } else {
        Some(rect)
    }
}

struct Region(HRGN);

impl Region {
    fn new(r: &RECT) -> Option<Self> {
        let rgn = unsafe { CreateRectRgn(r.left, r.top, r.right, r.bottom) };
        (!rgn.is_invalid()).then_some(Self(rgn))
    }

    /// 从自身扣掉 other；返回是否已经扣空
    fn subtract(&self, other: &Region) -> Option<bool> {
        let kind = unsafe { CombineRgn(Some(self.0), Some(self.0), Some(other.0), RGN_DIFF) };
        if kind == RGN_ERROR {
            return None;
        }
        Some(kind == NULLREGION)
    }
}

impl Drop for Region {
    fn drop(&mut self) {
        unsafe {
            let _ = DeleteObject(self.0.into());
        }
    }
}
