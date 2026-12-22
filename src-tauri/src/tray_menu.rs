//! 自绘托盘菜单（Windows）：系统菜单没法换样式，改用透明 WebView 画（tray.html），配色跟随皮肤的浮层令牌。
//! 第一次右键时在后台建窗口，隐藏后短期复用，右键只是重新定位并显示；失去焦点即隐藏。
//! macOS 菜单栏仍用系统菜单（见 main.rs）。

use std::sync::Mutex;
use std::time::Duration;

use anyhow::Context;
use gesture_platform::capture::{self as screen, Rect};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

use crate::i18n;
use crate::native_window::{self, Level};
use crate::state::AppState;

pub const LABEL: &str = "tray-menu";
const OPEN_EVENT: &str = "tray-menu:open";

#[derive(Default)]
pub struct TrayMenu(Mutex<Inner>);

#[derive(Default)]
struct Inner {
    phase: Phase,
    epoch: u64,
    /// 右键时的光标位置（物理像素）
    anchor: (i32, i32),
}

#[derive(Default, Clone, Copy)]
enum Phase {
    #[default]
    Absent,
    /// 窗口在建或页面在加载；pending 表示加载完要立即打开
    Loading {
        pending: bool,
    },
    Ready,
    Closing { reopen: bool },
}

impl Inner {
    fn begin_release(&mut self, epoch: u64) -> bool {
        if self.epoch != epoch || !matches!(self.phase, Phase::Ready) {
            return false;
        }
        self.phase = Phase::Closing { reopen: false };
        true
    }
}

#[derive(Serialize, Clone)]
struct MenuState {
    paused: bool,
    version: String,
    above: bool,
    texts: Texts,
}

#[derive(Serialize, Clone)]
struct Texts {
    settings: &'static str,
    pause: &'static str,
    screenshot: &'static str,
    record: &'static str,
    quit: &'static str,
    running: &'static str,
    paused: &'static str,
}

/// 托盘右键：在光标处打开菜单
pub fn open(app: &AppHandle, anchor: (i32, i32)) {
    let create = {
        let menu = app.state::<TrayMenu>();
        let mut inner = menu.0.lock().unwrap();
        inner.anchor = anchor;
        inner.epoch = inner.epoch.wrapping_add(1);
        match inner.phase {
            Phase::Ready => false,
            Phase::Closing { .. } => {
                inner.phase = Phase::Closing { reopen: true };
                return;
            }
            Phase::Loading { .. } => {
                inner.phase = Phase::Loading { pending: true };
                return;
            }
            Phase::Absent => {
                inner.phase = Phase::Loading { pending: true };
                true
            }
        }
    };
    if create {
        spawn_window(app);
    } else {
        emit_open(app);
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(LABEL) {
        if window.hide().is_err() {
            return;
        }
        let epoch = {
            let menu = app.state::<TrayMenu>();
            let mut inner = menu.0.lock().unwrap();
            if !matches!(inner.phase, Phase::Ready) {
                return;
            }
            inner.epoch = inner.epoch.wrapping_add(1);
            inner.epoch
        };
        crate::after_window_idle(app, move |app| {
            let Some(window) = app.get_webview_window(LABEL) else {
                return;
            };
            if window.is_visible().unwrap_or(true)
                || !app.state::<TrayMenu>().0.lock().unwrap().begin_release(epoch)
            {
                return;
            }
            if let Err(error) = window.destroy() {
                log::warn!("释放托盘菜单失败: {error}");
                set_phase(app, Phase::Ready);
            }
        });
    }
}

fn set_phase(app: &AppHandle, phase: Phase) {
    app.state::<TrayMenu>().0.lock().unwrap().phase = phase;
}

fn monitor_at(point: (i32, i32)) -> Option<screen::Monitor> {
    native_window::near_monitor(&screen::monitors().ok()?, point)
}

fn emit_open(app: &AppHandle) {
    let anchor = app.state::<TrayMenu>().0.lock().unwrap().anchor;
    // 光标在屏幕下半部（任务栏在底部）时菜单往上展开
    let above = monitor_at(anchor).is_none_or(|m| anchor.1 > m.work.y + m.work.h as i32 / 2);
    let state = MenuState {
        paused: app.state::<AppState>().paused(),
        version: app.package_info().version.to_string(),
        above,
        texts: Texts {
            settings: i18n::t("tray.settings"),
            pause: i18n::t("tray.pause"),
            screenshot: i18n::t("tray.screenshot"),
            record: i18n::t("tray.record"),
            quit: i18n::t("tray.quit"),
            running: i18n::t("tray.running"),
            paused: i18n::t("tray.pausedTip"),
        },
    };
    let _ = app.emit_to(LABEL, OPEN_EVENT, state);
}

fn spawn_window(app: &AppHandle) {
    let handle = app.clone();
    // WebView2 初始化会抽 Windows 消息，不能在托盘事件的调用栈里建窗口
    std::thread::spawn(move || {
        let built = WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("tray.html".into()))
            .title("NextGestures")
            .inner_size(280.0, 360.0)
            .decorations(false)
            .transparent(true)
            .visible(false)
            .focused(false)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .shadow(false)
            .build();
        let window = match built {
            Ok(window) => window,
            Err(error) => {
                log::warn!("创建托盘菜单失败: {error:#}");
                set_phase(&handle, Phase::Absent);
                return;
            }
        };
        let app = handle.clone();
        window.on_window_event(move |event| match event {
            WindowEvent::Focused(false) => hide(&app),
            WindowEvent::Destroyed => {
                let reopen = {
                    let menu = app.state::<TrayMenu>();
                    let mut inner = menu.0.lock().unwrap();
                    let reopen = matches!(inner.phase, Phase::Closing { reopen: true });
                    inner.phase = Phase::Absent;
                    reopen.then_some(inner.anchor)
                };
                if let Some(anchor) = reopen {
                    open(&app, anchor);
                }
            }
            _ => {}
        });
        let _ = handle.run_on_main_thread(move || {
            if let Err(error) = native_window::configure(&window, Level::Floating) {
                log::warn!("设置托盘菜单窗口失败: {error:#}");
            }
        });
    });
}

#[tauri::command]
pub fn tray_menu_ready(app: AppHandle) {
    let pending = {
        let menu = app.state::<TrayMenu>();
        let mut inner = menu.0.lock().unwrap();
        let pending = matches!(inner.phase, Phase::Loading { pending: true });
        inner.phase = Phase::Ready;
        pending
    };
    if pending {
        emit_open(&app);
    }
}

/// 前端量好尺寸（CSS 像素，含四周给阴影留的 margin）后调用：把菜单本体贴到光标处并显示
#[tauri::command]
pub async fn tray_menu_show(
    app: AppHandle,
    width: f64,
    height: f64,
    margin: f64,
) -> Result<(), String> {
    let anchor = app.state::<TrayMenu>().0.lock().unwrap().anchor;
    let owner = app.clone();
    native_window::on_main(&app, move || {
        let window = owner
            .get_webview_window(LABEL)
            .context("托盘菜单窗口不存在")?;
        let monitor = monitor_at(anchor).context("找不到显示器")?;
        let rect = place(
            anchor,
            monitor.work,
            monitor.css_scale,
            width,
            height,
            margin,
        );
        native_window::set_frame(&window, rect)?;
        window.show()?;
        // 跨 DPI 移动时系统会按新 DPI 缩放窗口，显示后再校正一次
        native_window::set_frame(&window, rect)?;
        native_window::foreground(&window)?;
        window.set_focus()?;
        Ok(())
    })
    .map_err(|e| format!("{e:#}"))
}

/// 菜单本体默认左下角贴光标往右上展开；右侧放不下就往左，上方放不下就往下，最后夹进工作区
fn place(anchor: (i32, i32), work: Rect, scale: f64, width: f64, height: f64, margin: f64) -> Rect {
    let px = |v: f64| (v * scale).round() as i32;
    let m = px(margin);
    let (w, h) = (px(width), px(height));
    let (pw, ph) = (w - 2 * m, h - 2 * m);
    let mut x = anchor.0;
    if x + pw > work.right() {
        x = anchor.0 - pw;
    }
    let mut y = anchor.1 - ph;
    if y < work.y {
        y = anchor.1;
    }
    x = x.min(work.right() - pw).max(work.x);
    y = y.min(work.bottom() - ph).max(work.y);
    Rect {
        x: x - m,
        y: y - m,
        w: w.max(1) as u32,
        h: h.max(1) as u32,
    }
}

#[tauri::command]
pub fn tray_menu_hide(app: AppHandle) {
    hide(&app);
}

#[tauri::command]
pub fn tray_menu_pick(app: AppHandle, id: String) {
    // 开关类保持菜单打开，让用户看到状态变化；其他操作先关菜单
    if id != "pause" {
        hide(&app);
    }
    let handle = app.clone();
    match id.as_str() {
        "settings" => {
            let _ = app.run_on_main_thread(move || crate::settings_window::show(&handle));
        }
        "pause" => {
            let _ = app.run_on_main_thread(move || {
                let paused = handle.state::<AppState>().paused();
                crate::set_enabled(&handle, paused);
            });
        }
        // 等菜单从屏幕上消失再截图，免得把菜单截进去
        "screenshot" => {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                crate::capture::screenshot(handle);
            });
        }
        "record" => {
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_millis(150));
                crate::capture::record(handle);
            });
        }
        "quit" => app.exit(0),
        _ => {}
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_latest_idle_timer_can_close_a_ready_menu() {
        let mut menu = Inner { phase: Phase::Ready, epoch: 3, ..Inner::default() };
        assert!(!menu.begin_release(1));
        assert!(menu.begin_release(3));
        assert!(!menu.begin_release(3));
    }

    const WORK: Rect = Rect {
        x: 0,
        y: 0,
        w: 1920,
        h: 1040,
    };

    #[test]
    fn opens_up_and_right_from_a_bottom_tray() {
        let r = place((1500, 1050), WORK, 1.0, 276.0, 300.0, 14.0);
        // 本体 248x272，左下角贴着光标，再被夹回工作区底边
        assert_eq!((r.x + 14, r.w, r.h), (1500, 276, 300));
        assert_eq!(r.y + 14 + 272, 1040);
    }

    #[test]
    fn flips_left_at_the_right_edge_and_down_from_a_top_tray() {
        let r = place((1910, 5), WORK, 1.0, 276.0, 300.0, 14.0);
        assert_eq!(r.x + 14 + 248, 1910);
        assert_eq!(r.y + 14, 5);
    }

    #[test]
    fn scales_css_pixels() {
        let r = place((1000, 1000), WORK, 1.5, 276.0, 300.0, 14.0);
        assert_eq!((r.w, r.h), (414, 450));
    }
}
