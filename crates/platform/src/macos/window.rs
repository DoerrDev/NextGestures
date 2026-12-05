//! 窗口与前台程序查询：NSWorkspace / CGWindowList。
//! 应用身份见 `appinfo`：bundle id 优先，其次可执行文件名。

use objc2::runtime::AnyObject;
use objc2_core_foundation::{CFArray, CGPoint, CFString};
use objc2_core_graphics::{
    CGDisplayBounds, CGGetDisplaysWithPoint, CGWindowListCopyWindowInfo, CGWindowListOption,
    kCGWindowAlpha, kCGWindowBounds, kCGWindowLayer, kCGWindowName, kCGWindowNumber,
    kCGWindowOwnerName, kCGWindowOwnerPID,
};
use objc2_foundation::{NSArray, NSDictionary, NSNumber, NSString};
use std::sync::atomic::{AtomicBool, Ordering};

use super::appinfo;
pub use crate::types::WindowInfo;

/// CGWindowList 里一项的纯数据形式，便于单测
#[derive(Debug, Clone, Default, PartialEq)]
pub(crate) struct RawWin {
    pub number: i64,
    pub pid: i32,
    pub layer: i32,
    pub alpha: f64,
    pub owner: String,
    /// 需要「屏幕录制」权限才有值
    pub name: String,
    /// x, y, w, h（全局坐标，左上原点，与 CGEvent 一致）
    pub bounds: (f64, f64, f64, f64),
}

impl RawWin {
    fn contains(&self, pt: (i32, i32)) -> bool {
        let (x, y, w, h) = self.bounds;
        let (px, py) = (f64::from(pt.0), f64::from(pt.1));
        px >= x && px < x + w && py >= y && py < y + h
    }
}

/// 前到后排列的窗口里，命中坐标的第一个普通窗口（layer 0、非全透明、非本进程）
pub(crate) fn hit_test(wins: &[RawWin], pt: (i32, i32), own_pid: i32) -> Option<&RawWin> {
    wins.iter().find(|w| w.layer == 0 && w.alpha > 0.0 && w.pid != own_pid && w.contains(pt))
}

type Dict = NSDictionary<NSString, AnyObject>;

fn dict_str(d: &Dict, key: &NSString) -> String {
    d.objectForKey(key)
        .and_then(|v| v.downcast::<NSString>().ok())
        .map(|s| s.to_string())
        .unwrap_or_default()
}

fn dict_num(d: &Dict, key: &NSString) -> Option<f64> {
    d.objectForKey(key).and_then(|v| v.downcast::<NSNumber>().ok()).map(|n| n.doubleValue())
}

/// CFString 常量 → NSString（二者免费桥接）
fn ns(s: &'static CFString) -> &'static NSString {
    unsafe { &*(s as *const CFString).cast::<NSString>() }
}

fn parse(d: &Dict) -> Option<RawWin> {
    let bounds = d.objectForKey(ns(unsafe { kCGWindowBounds }))?;
    let bounds: &Dict = unsafe { &*(&*bounds as *const AnyObject).cast::<Dict>() };
    let get = |k: &str| dict_num(bounds, &NSString::from_str(k));
    let (number, pid, layer, alpha, owner, name) = unsafe {
        (kCGWindowNumber, kCGWindowOwnerPID, kCGWindowLayer, kCGWindowAlpha, kCGWindowOwnerName, kCGWindowName)
    };
    Some(RawWin {
        number: dict_num(d, ns(number))? as i64,
        pid: dict_num(d, ns(pid))? as i32,
        layer: dict_num(d, ns(layer)).unwrap_or(0.0) as i32,
        alpha: dict_num(d, ns(alpha)).unwrap_or(1.0),
        owner: dict_str(d, ns(owner)),
        name: dict_str(d, ns(name)),
        bounds: (get("X")?, get("Y")?, get("Width")?, get("Height")?),
    })
}

/// 屏幕上的窗口，前到后（CGWindowList 线程安全）
pub(crate) fn on_screen_windows() -> Vec<RawWin> {
    let Some(list) = CGWindowListCopyWindowInfo(
        CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements,
        0,
    ) else {
        return Vec::new();
    };
    let arr: &NSArray<Dict> = unsafe { &*(&*list as *const CFArray).cast::<NSArray<Dict>>() };
    arr.iter().filter_map(|d| parse(&d)).collect()
}

fn own_pid() -> i32 {
    std::process::id() as i32
}

fn target_at(pt: (i32, i32)) -> Option<RawWin> {
    let wins = on_screen_windows();
    hit_test(&wins, pt, own_pid()).cloned()
}

/// 前台窗口是否全屏：前台 App 的最前窗口完整覆盖其所在显示器（含菜单栏区域）
pub fn foreground_fullscreen() -> bool {
    let Some(app) = appinfo::frontmost() else { return false };
    let pid = app.processIdentifier();
    let wins = on_screen_windows();
    let Some(w) = wins.iter().find(|w| w.pid == pid && w.layer == 0 && w.alpha > 0.0) else {
        return false;
    };
    let (x, y, ww, wh) = w.bounds;
    let center = CGPoint::new(x + ww / 2.0, y + wh / 2.0);
    let (mut id, mut n) = (0u32, 0u32);
    if unsafe { CGGetDisplaysWithPoint(center, 1, &mut id, &mut n) }.0 != 0 || n == 0 {
        return false;
    }
    let d = CGDisplayBounds(id);
    covers(w.bounds, (d.origin.x, d.origin.y, d.size.width, d.size.height))
}

pub(crate) fn covers(win: (f64, f64, f64, f64), disp: (f64, f64, f64, f64)) -> bool {
    const EPS: f64 = 1.0;
    win.0 <= disp.0 + EPS
        && win.1 <= disp.1 + EPS
        && win.0 + win.2 >= disp.0 + disp.2 - EPS
        && win.1 + win.3 >= disp.1 + disp.3 - EPS
}

/// 前台窗口的平台句柄（macOS 用前台进程 pid）
pub fn foreground_hwnd() -> usize {
    appinfo::frontmost().map(|a| a.processIdentifier().max(0) as usize).unwrap_or(0)
}

/// 前台程序身份：bundle id（如 `com.google.Chrome`），无 bundle 时为可执行文件名（小写）
pub fn foreground_exe() -> String {
    appinfo::frontmost().map(|a| appinfo::ident_of_app(&a).id).unwrap_or_default()
}

/// 坐标处顶层窗口的 window number
pub fn root_hwnd_at(pt: (i32, i32)) -> isize {
    target_at(pt).map(|w| w.number as isize).unwrap_or(0)
}

pub fn exe_at_point(pt: (i32, i32)) -> String {
    target_at(pt).and_then(|w| appinfo::ident_of_pid(w.pid)).map(|i| i.id).unwrap_or_default()
}

/// 准心拾取：坐标处窗口的 身份/路径/标题/图标。本进程窗口会被跳过（取其下方窗口）。
/// 标题优先用窗口名（需屏幕录制权限），否则回落到 App 本地化名
pub fn window_info_from_point(pt: (i32, i32)) -> Option<WindowInfo> {
    let w = target_at(pt)?;
    let ident = appinfo::ident_of_pid(w.pid)?;
    let title = [&w.name, &ident.name, &w.owner].into_iter().find(|s| !s.is_empty()).cloned().unwrap_or_default();
    let icon = if ident.path.is_empty() { String::new() } else { appinfo::icon_for_path(&ident.path) };
    Some(WindowInfo { hwnd: w.number as isize, exe: ident.id, path: ident.path, title, icon })
}

static CURSOR_PUSHED: AtomicBool = AtomicBool::new(false);

/// 拾取态十字准心。限制：macOS 不允许改其他 App 的系统光标，
/// 这里只用 NSCursor push/pop（投递到主线程），通常只在本进程窗口上生效；
/// 完整方案需要全屏透明覆盖窗口，暂不实现
pub fn set_pick_cursor() {
    if !CURSOR_PUSHED.swap(true, Ordering::AcqRel) {
        on_main(|| objc2_app_kit::NSCursor::crosshairCursor().push());
    }
}

pub fn restore_cursor() {
    if CURSOR_PUSHED.swap(false, Ordering::AcqRel) {
        on_main(|| objc2_app_kit::NSCursor::crosshairCursor().pop());
    }
}

fn on_main(f: impl FnOnce() + Send + 'static) {
    if objc2::MainThreadMarker::new().is_some() {
        f();
        return;
    }
    unsafe extern "C" {
        static _dispatch_main_q: u8;
        fn dispatch_async_f(queue: *const std::ffi::c_void, ctx: *mut std::ffi::c_void, work: extern "C" fn(*mut std::ffi::c_void));
    }
    extern "C" fn run(ctx: *mut std::ffi::c_void) {
        let f = unsafe { Box::from_raw(ctx.cast::<Box<dyn FnOnce() + Send>>()) };
        f();
    }
    let boxed: Box<Box<dyn FnOnce() + Send>> = Box::new(Box::new(f));
    unsafe { dispatch_async_f((&raw const _dispatch_main_q).cast(), Box::into_raw(boxed).cast(), run) };
}

#[cfg(test)]
mod tests {
    use super::*;

    fn win(number: i64, pid: i32, layer: i32, b: (f64, f64, f64, f64)) -> RawWin {
        RawWin { number, pid, layer, alpha: 1.0, bounds: b, ..Default::default() }
    }

    #[test]
    fn hit_test_picks_front_most_normal_window() {
        let wins = vec![
            win(1, 10, 25, (0.0, 0.0, 1000.0, 30.0)), // 菜单栏层
            win(2, 99, 0, (0.0, 0.0, 500.0, 500.0)),  // 本进程
            win(3, 20, 0, (100.0, 100.0, 300.0, 300.0)),
            win(4, 30, 0, (0.0, 0.0, 1000.0, 1000.0)),
        ];
        assert_eq!(hit_test(&wins, (150, 150), 99).unwrap().number, 3);
        assert_eq!(hit_test(&wins, (450, 450), 99).unwrap().number, 4);
        assert_eq!(hit_test(&wins, (10, 10), 99).unwrap().number, 4);
        assert!(hit_test(&wins, (2000, 2000), 99).is_none());
        // 右/下边界为开区间
        assert_eq!(hit_test(&wins, (400, 400), 99).unwrap().number, 4);
    }

    #[test]
    fn fullscreen_requires_covering_display() {
        let d = (0.0, 0.0, 1920.0, 1080.0);
        assert!(covers((0.0, 0.0, 1920.0, 1080.0), d));
        assert!(!covers((0.0, 25.0, 1920.0, 1055.0), d)); // 有菜单栏的最大化
    }

    #[test]
    fn live_queries_do_not_panic_off_main_thread() {
        std::thread::spawn(|| {
            let wins = on_screen_windows();
            println!("on-screen windows: {}", wins.len());
            for w in wins.iter().take(3) {
                println!("  {w:?}");
            }
            println!("foreground_exe = {:?}", foreground_exe());
            println!("fullscreen = {}", foreground_fullscreen());
            println!("info = {:?}", window_info_from_point((100, 100)).map(|i| (i.exe, i.title, i.icon.len())));
        })
        .join()
        .unwrap();
    }
}
