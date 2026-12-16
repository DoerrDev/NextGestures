use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{
    AppHandle, Emitter, LogicalSize, Manager, PhysicalSize, WebviewWindow, WebviewWindowBuilder,
    Window,
};

pub const LABEL: &str = "main";
pub const TRAY_ARG: &str = "--tray";

pub struct Lifecycle {
    inner: Mutex<State>,
    layout_path: PathBuf,
}

impl Lifecycle {
    pub fn load(layout_path: PathBuf) -> Self {
        Self {
            inner: Mutex::new(State {
                layout: WindowLayout::load(&layout_path),
                ..State::default()
            }),
            layout_path,
        }
    }
}

#[derive(Default)]
struct State {
    phase: Phase,
    close_token: u32,
    release_requested: bool,
    layout: Option<WindowLayout>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
struct WindowLayout {
    /// 最大化时保留正常窗口的尺寸；用逻辑像素适配显示缩放变化。
    normal_size: Option<LogicalSize<f64>>,
    maximized: bool,
}

impl Default for WindowLayout {
    fn default() -> Self {
        Self {
            normal_size: None,
            maximized: true,
        }
    }
}

impl WindowLayout {
    fn load(path: &Path) -> Option<Self> {
        let mut layout: Self = serde_json::from_slice(&std::fs::read(path).ok()?).ok()?;
        layout.normal_size = layout.normal_size.filter(valid_size);
        Some(layout)
    }

    fn save(self, path: &Path) -> anyhow::Result<()> {
        let folder = path.parent().unwrap_or_else(|| Path::new("."));
        let file = tempfile::NamedTempFile::new_in(folder)?;
        serde_json::to_writer(file.as_file(), &self)?;
        file.persist(path)?;
        Ok(())
    }

    fn remember(&mut self, maximized: bool, size: Option<LogicalSize<f64>>) {
        if maximized {
            self.maximized = true;
        } else if let Some(size) = size.filter(valid_size) {
            self.maximized = false;
            self.normal_size = Some(size);
        }
    }

    fn fitted_size(self, screen: LogicalSize<f64>, available: LogicalSize<f64>) -> LogicalSize<f64> {
        let size = self
            .normal_size
            .unwrap_or_else(|| LogicalSize::new(screen.width * 0.65, screen.height * 0.75));
        // 遵守设置窗口的最小尺寸，并在更换显示器或缩放后尽量放进工作区。
        LogicalSize::new(
            size.width.clamp(880.0, available.width.max(880.0)),
            size.height.clamp(560.0, available.height.max(560.0)),
        )
    }
}

fn valid_size(size: &LogicalSize<f64>) -> bool {
    size.width.is_finite() && size.height.is_finite() && size.width > 0.0 && size.height > 0.0
}

#[derive(Default, PartialEq, Eq)]
enum Phase {
    #[default]
    Ready,
    Opening,
    Closing {
        reopen: bool,
    },
}

pub fn show(app: &AppHandle) {
    {
        let state = app.state::<Lifecycle>();
        let mut state = state.inner.lock().unwrap();
        match &mut state.phase {
            Phase::Opening => return,
            Phase::Closing { reopen } => {
                *reopen = true;
                return;
            }
            Phase::Ready => {}
        }
        // 托盘快速点回设置时，作废旧页面尚未答复的关闭请求。
        state.release_requested = false;
        if let Some(win) = app.get_webview_window(LABEL) {
            drop(state);
            reveal(&win);
            return;
        }
        state.phase = Phase::Opening;
    }

    let handle = app.clone();
    // WebView2 初始化会泵送 Windows 消息。从 worker 发起创建，避免卡住窗口事件回调。
    let worker = std::thread::Builder::new()
        .name("settings-webview".into())
        .spawn(move || {
            let result = create(&handle);
            let _ = handle.run_on_main_thread({
                let handle = handle.clone();
                move || {
                    let lifecycle = handle.state::<Lifecycle>();
                    if let Ok(win) = &result {
                        let layout = lifecycle.inner.lock().unwrap().layout.unwrap_or_default();
                        restore_layout(win, layout);
                    }
                    lifecycle.inner.lock().unwrap().phase = Phase::Ready;
                    match result {
                        Ok(win) => {
                            reveal(&win);
                            #[cfg(windows)]
                            watch_occlusion(&handle);
                        }
                        Err(e) => log::error!("创建设置窗口失败: {e}"),
                    }
                }
            });
        });
    if let Err(e) = worker {
        app.state::<Lifecycle>().inner.lock().unwrap().phase = Phase::Ready;
        log::error!("启动设置窗口线程失败: {e}");
    }
}

fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == LABEL)
        .ok_or_else(|| tauri::Error::WindowNotFound)?;
    WebviewWindowBuilder::from_config(app, config)?
        .visible(false)
        .build()
}

#[cfg(target_os = "macos")]
pub fn refresh_dock_presence(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if let Some(win) = handle.get_webview_window(LABEL)
            && win.is_visible().unwrap_or(false)
        {
            let focused = win.is_focused().unwrap_or(false);
            set_dock_presence(&handle, true);
            // Switching to Accessory can hide or deactivate a visible settings window.
            if focused {
                let _ = crate::native_window::foreground(&win);
            }
        }
    });
}

/// Only show the Dock icon while settings are open and menu-bar-only mode is off.
#[cfg(target_os = "macos")]
fn set_dock_presence(app: &AppHandle, visible: bool) {
    let state = app.state::<crate::AppState>();
    let menu_bar_only = state.config.read().unwrap().settings.menu_bar_only;
    let policy = if visible && !menu_bar_only {
        tauri::ActivationPolicy::Regular
    } else {
        tauri::ActivationPolicy::Accessory
    };
    if let Err(error) = app.set_activation_policy(policy) {
        log::warn!("无法切换激活策略: {error}");
    }
}

fn reveal(win: &WebviewWindow) {
    #[cfg(target_os = "macos")]
    set_dock_presence(win.app_handle(), true);
    let _ = win.show();
    let _ = win.unminimize();
    #[cfg(target_os = "macos")]
    {
        let window = win.clone();
        let _ = win.run_on_main_thread(move || {
            if let Err(error) = crate::native_window::foreground(&window) {
                log::warn!("无法将设置窗口带到前台: {error:#}");
            }
        });
    }
    #[cfg(not(target_os = "macos"))]
    let _ = win.set_focus();
    super::notify_main_visibility(win.app_handle(), true);
}

/// 新窗口在显示前恢复尺寸；没有历史记录时沿用首次打开的默认布局。
fn restore_layout(win: &WebviewWindow, layout: WindowLayout) {
    let size = if let Ok(Some(monitor)) = win.current_monitor() {
        let scale = monitor.scale_factor();
        let screen = monitor.size().to_logical(scale);
        let work = monitor.work_area().size;
        let frame = match (win.outer_size(), win.inner_size()) {
            (Ok(outer), Ok(inner)) => PhysicalSize::new(
                outer.width.saturating_sub(inner.width),
                outer.height.saturating_sub(inner.height),
            ),
            _ => PhysicalSize::default(),
        };
        let available = PhysicalSize::new(
            work.width.saturating_sub(frame.width),
            work.height.saturating_sub(frame.height),
        )
        .to_logical(scale);
        Some(layout.fitted_size(screen, available))
    } else {
        layout.normal_size
    };
    if let Some(size) = size {
        let _ = win.set_size(size);
        let _ = win.center();
    }
    if layout.maximized {
        let _ = win.maximize();
    }
}

/// 调用方确认窗口可见且未最小化；全屏尺寸也不作为正常窗口尺寸保存。
pub fn remember_layout(win: &Window, size: PhysicalSize<u32>) {
    if win.is_fullscreen().unwrap_or(false) {
        return;
    }
    let Ok(maximized) = win.is_maximized() else {
        return;
    };
    let size = if maximized {
        None
    } else {
        win.scale_factor().ok().map(|scale| size.to_logical(scale))
    };
    let lifecycle = win.app_handle().state::<Lifecycle>();
    let mut state = lifecycle.inner.lock().unwrap();
    if state.phase == Phase::Ready && !state.release_requested {
        state
            .layout
            .get_or_insert_with(WindowLayout::default)
            .remember(maximized, size);
    }
}

/// 托盘重开只读内存；真正退出应用时再落盘，避免频繁拖动或开关窗口时写磁盘。
pub fn save_layout(app: &AppHandle) {
    let lifecycle = app.state::<Lifecycle>();
    let layout = lifecycle.inner.lock().unwrap().layout;
    if let Some(layout) = layout
        && let Err(error) = layout.save(&lifecycle.layout_path)
    {
        log::warn!("保存设置窗口布局失败: {error:#}");
    }
}

pub fn hide(app: &AppHandle) {
    gesture_platform::keyrec::sequence::cancel(None);
    crate::overlay::hide_preview(app);
    // 窗口关掉后没人接收录制结果（编辑面板、新手教程都会进入录制），别让引擎停在录制状态吞掉手势
    {
        let state = app.state::<crate::state::AppState>();
        if state
            .recording
            .swap(false, std::sync::atomic::Ordering::Relaxed)
        {
            state.push_to_hook();
        }
    }
    let Some(win) = app.get_webview_window(LABEL) else {
        return;
    };
    // 关闭前再读一次当前状态，随后即使销毁 WebView 也能恢复。
    if win.is_visible().unwrap_or(false)
        && !win.is_minimized().unwrap_or(true)
        && let Ok(size) = win.inner_size()
    {
        remember_layout(&win.as_ref().window(), size);
    }
    let token = {
        let state = app.state::<Lifecycle>();
        let mut state = state.inner.lock().unwrap();
        if state.phase != Phase::Ready {
            return;
        }
        state.close_token = state.close_token.wrapping_add(1);
        state.release_requested = true;
        state.close_token
    };
    let _ = win.hide();
    #[cfg(target_os = "macos")]
    set_dock_presence(app, false);
    super::notify_main_visibility(app, false);
    // 前端确认没有草稿或保存操作后才销毁 WebView。
    let _ = win.emit_to(LABEL, "settings:release-requested", token);
}

#[tauri::command]
pub fn release_settings(win: WebviewWindow, token: u32) {
    if win.label() != LABEL {
        return;
    }
    let app = win.app_handle().clone();
    let _ = app.run_on_main_thread(move || {
        let state = win.app_handle().state::<Lifecycle>();
        {
            let mut state = state.inner.lock().unwrap();
            if state.phase != Phase::Ready || !state.release_requested || state.close_token != token
            {
                return;
            }
            state.release_requested = false;
            state.phase = Phase::Closing { reopen: false };
        }
        if let Err(e) = win.destroy() {
            state.inner.lock().unwrap().phase = Phase::Ready;
            log::warn!("释放设置窗口失败: {e}");
        }
    });
}

pub fn on_destroyed(app: &AppHandle) {
    let reopen = {
        let state = app.state::<Lifecycle>();
        let mut state = state.inner.lock().unwrap();
        matches!(
            std::mem::take(&mut state.phase),
            Phase::Closing { reopen: true }
        )
    };
    if reopen {
        show(app);
    }
}

/// 设置窗口存在期间的遮挡检查间隔。只在窗口不在前台时才真正去枚举窗口
#[cfg(windows)]
const OCCLUSION_POLL: std::time::Duration = std::time::Duration::from_secs(1);

/// 每个设置窗口实例一条检查线程；窗口销毁或被新实例取代后自行退出
#[cfg(windows)]
fn watch_occlusion(app: &AppHandle) {
    use std::sync::atomic::{AtomicU32, Ordering::Relaxed};
    static GENERATION: AtomicU32 = AtomicU32::new(0);
    let generation = GENERATION.fetch_add(1, Relaxed).wrapping_add(1);
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("settings-occlusion".into())
        .spawn(move || {
            loop {
                std::thread::sleep(OCCLUSION_POLL);
                if GENERATION.load(Relaxed) != generation || app.get_webview_window(LABEL).is_none()
                {
                    break;
                }
                recheck_visibility(&app);
            }
        });
    if let Err(e) = spawned {
        log::warn!("启动设置窗口遮挡检查失败: {e}");
    }
}

/// 重新计算设置窗口是否看得见（含被其它窗口完全遮挡），有变化时通知前端
#[cfg(windows)]
pub fn recheck_visibility(app: &AppHandle) {
    let Some(win) = app.get_webview_window(LABEL) else {
        return;
    };
    let Ok(hwnd) = win.hwnd() else { return };
    let shown = crate::occlusion::is_shown(windows::Win32::Foundation::HWND(hwnd.0));
    if shown != super::main_shown() {
        super::notify_main_visibility(app, shown);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maximized_layout_keeps_the_last_normal_size() {
        let normal = LogicalSize::new(1030.0, 690.0);
        let mut layout = WindowLayout::default();
        assert!(layout.maximized);
        layout.remember(false, Some(normal));
        assert!(!layout.maximized);
        assert_eq!(layout.normal_size, Some(normal));
        layout.remember(true, Some(LogicalSize::new(1920.0, 1040.0)));
        assert!(layout.maximized);
        assert_eq!(layout.normal_size, Some(normal));
        layout.remember(false, Some(LogicalSize::new(0.0, 0.0)));
        assert!(layout.maximized);
        assert_eq!(layout.normal_size, Some(normal));
        layout.remember(false, Some(normal));
        assert!(!layout.maximized);
    }

    #[test]
    fn restored_size_fits_a_smaller_work_area() {
        let screen = LogicalSize::new(1440.0, 900.0);
        let available = LogicalSize::new(1424.0, 824.0);
        let mut layout = WindowLayout::default();
        assert_eq!(
            layout.fitted_size(screen, available),
            LogicalSize::new(936.0, 675.0)
        );
        layout.remember(false, Some(LogicalSize::new(1800.0, 1000.0)));
        assert_eq!(layout.fitted_size(screen, available), available);
    }

    #[test]
    fn saved_layout_survives_restart_and_corrupt_file_falls_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings-window.json");
        assert!(WindowLayout::load(&path).is_none());
        let mut layout = WindowLayout::default();
        layout.remember(false, Some(LogicalSize::new(1220.0, 810.0)));
        layout.save(&path).unwrap();
        assert_eq!(WindowLayout::load(&path), Some(layout));
        layout.remember(true, None);
        layout.save(&path).unwrap();
        assert_eq!(WindowLayout::load(&path), Some(layout));
        std::fs::write(&path, b"invalid json").unwrap();
        assert!(WindowLayout::load(&path).is_none());
    }
}
