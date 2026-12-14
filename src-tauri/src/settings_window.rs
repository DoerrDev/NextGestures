use std::sync::Mutex;

use tauri::{AppHandle, Emitter, Manager, WebviewWindow, WebviewWindowBuilder};

pub const LABEL: &str = "main";
pub const TRAY_ARG: &str = "--tray";

#[derive(Default)]
pub struct Lifecycle {
    inner: Mutex<State>,
}

#[derive(Default)]
struct State {
    phase: Phase,
    close_token: u32,
    release_requested: bool,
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
                    handle.state::<Lifecycle>().inner.lock().unwrap().phase = Phase::Ready;
                    match result {
                        Ok(win) => {
                            size_window(&win);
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

/// 设置窗口打开期间显示 Dock 图标并加入 Cmd+Tab，关闭后恢复纯托盘形态。
#[cfg(target_os = "macos")]
fn set_dock_presence(app: &AppHandle, visible: bool) {
    let policy = if visible {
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

/// 主窗口默认最大化；还原后占当前显示器 65% 宽、75% 高并居中。
fn size_window(win: &WebviewWindow) {
    if let Ok(Some(monitor)) = win.current_monitor() {
        let screen = monitor.size().to_logical::<f64>(monitor.scale_factor());
        let size = tauri::LogicalSize::new(
            (screen.width * 0.65).max(880.0),
            (screen.height * 0.75).max(560.0),
        );
        let _ = win.set_size(size);
        let _ = win.center();
    }
    let _ = win.maximize();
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
