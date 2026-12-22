use std::sync::Mutex;
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use gesture_core::config::TrailMode;
use gesture_platform::capture::Rect;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};
#[cfg(windows)]
use tauri::{PhysicalPosition, PhysicalSize};

use crate::i18n;
use crate::state::AppState;

pub const LABEL: &str = "overlay";
const IDLE_TIMEOUT: Duration = Duration::from_secs(60);
const LOAD_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_PENDING_EVENTS: usize = 4096;
/// 唤醒、亮屏、解锁会接连到来，合并成一次重建
const REFRESH_DELAY: Duration = Duration::from_secs(2);
/// 最近还有手势或提示时推迟重建，留出笔迹和提示淡出的时间
const REFRESH_IDLE: Duration = Duration::from_secs(4);

#[derive(Default)]
pub struct Overlay(Mutex<Lifecycle>);

#[derive(Default)]
enum Phase {
    #[default]
    Absent,
    Loading {
        native_ready_at: Option<Instant>,
        listeners_ready: bool,
    },
    Ready,
    Closing,
}

#[derive(Serialize)]
struct Pending {
    event: &'static str,
    payload: serde_json::Value,
}

#[derive(Default)]
struct Lifecycle {
    phase: Phase,
    generation: u32,
    pending: Vec<Pending>,
    preview_open: bool,
    stroke_active: bool,
    timer_running: bool,
    /// 窗口需要在空闲时重建
    stale: bool,
    refresh_running: bool,
    /// 本次销毁后立即重新预热
    reopen: bool,
    last_event: Option<Instant>,
    mode: TrailMode,
    // Keep this separate from last_event: pointer movement must not block macOS wake recovery.
    last_pointer: Option<Instant>,
}

#[derive(Debug, PartialEq)]
enum Refresh {
    Done,
    Wait,
    Rebuild,
}

impl Lifecycle {
    fn deadline(&self) -> Option<Instant> {
        match self.phase {
            Phase::Loading {
                native_ready_at, ..
            } => native_ready_at.map(|at| at + LOAD_TIMEOUT),
            _ => None,
        }
    }

    fn start_loading(&mut self) -> u32 {
        self.generation = self.generation.wrapping_add(1);
        self.phase = Phase::Loading {
            native_ready_at: None,
            listeners_ready: false,
        };
        self.generation
    }

    fn warm(&mut self) -> Option<u32> {
        match self.phase {
            Phase::Absent => Some(self.start_loading()),
            Phase::Closing => {
                self.reopen = true;
                None
            }
            Phase::Loading { .. } | Phase::Ready => None,
        }
    }

    fn pointer_activity(&mut self, now: Instant) -> Option<u32> {
        if self.mode != TrailMode::Auto {
            return None;
        }
        self.last_pointer = Some(now);
        self.warm()
    }

    // One timer per ready window. Old callbacks must never retire its replacement.
    fn idle_step(&mut self, generation: u32, now: Instant) -> Idle {
        if self.generation != generation || !matches!(self.phase, Phase::Ready) {
            return Idle::Stop;
        }
        if self.mode == TrailMode::Resident || self.preview_open || self.stroke_active {
            return Idle::Wait(IDLE_TIMEOUT);
        }
        if let Some(at) = self.last_event.max(self.last_pointer) {
            let remaining = IDLE_TIMEOUT.saturating_sub(now.saturating_duration_since(at));
            if !remaining.is_zero() {
                return Idle::Wait(remaining);
            }
        }
        self.phase = Phase::Closing;
        Idle::Release
    }

    fn refresh_step(&mut self, now: Instant) -> Refresh {
        if !self.stale {
            return Refresh::Done;
        }
        match self.phase {
            // 下次创建的本来就是新窗口
            Phase::Absent | Phase::Closing => {
                self.stale = false;
                Refresh::Done
            }
            Phase::Loading { .. } => Refresh::Wait,
            Phase::Ready => {
                let busy = self.preview_open
                    || self.stroke_active
                    || self
                        .last_event
                        .is_some_and(|at| now.saturating_duration_since(at) < REFRESH_IDLE);
                if busy {
                    return Refresh::Wait;
                }
                self.stale = false;
                self.reopen = true;
                self.phase = Phase::Closing;
                Refresh::Rebuild
            }
        }
    }
}

/// 长时间睡眠后 macOS 可能一直把轨迹层当作不可见，轨迹只在起笔时闪一下，重启应用才恢复。
/// 唤醒、亮屏、解锁后换一个新窗口；正在使用时等空闲再换。
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn refresh(app: &AppHandle) {
    {
        let overlay = app.state::<Overlay>();
        let mut state = overlay.0.lock().unwrap();
        state.stale = true;
        if state.refresh_running {
            return;
        }
        state.refresh_running = true;
    }
    arm_refresh(app);
}

fn arm_refresh(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(REFRESH_DELAY);
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let step = {
                let overlay = app.state::<Overlay>();
                let mut state = overlay.0.lock().unwrap();
                let step = state.refresh_step(Instant::now());
                state.refresh_running = step == Refresh::Wait;
                step
            };
            match step {
                Refresh::Done => {}
                Refresh::Wait => arm_refresh(&app),
                Refresh::Rebuild => {
                    use gesture_platform::diagnostics::{Event, record};
                    log::info!("系统唤醒后重建手势轨迹层");
                    record(Event::OverlayRefresh);
                    destroy_window(&app);
                }
            }
        });
    });
}

/// Apply changes immediately, including activation after pause and config import.
pub fn sync_mode(app: &AppHandle) {
    let app_state = app.state::<AppState>();
    let mode = {
        let cfg = app_state.config.read().unwrap();
        if app_state.paused() || cfg.settings.quiet_mode {
            TrailMode::Economy
        } else {
            cfg.settings.trail_mode
        }
    };
    let overlay = app.state::<Overlay>();
    let generation = {
        let mut state = overlay.0.lock().unwrap();
        if state.mode != mode {
            state.last_pointer = None;
            state.mode = mode;
        }
        if mode != TrailMode::Economy { state.warm() } else { None }
    };
    if let Some(generation) = generation {
        request_create(app, generation);
    }
}

pub fn pointer_activity(app: &AppHandle) {
    let overlay = app.state::<Overlay>();
    let generation = overlay.0.lock().unwrap().pointer_activity(Instant::now());
    if let Some(generation) = generation {
        request_create(app, generation);
    }
}

/// 启动事件会按需创建窗口，后续事件只向现有或已排队创建的窗口发送。
/// 返回值表示已提交或进入冷启动队列，前端实际收到的数量独立记录。
pub fn emit(app: &AppHandle, event: &'static str, payload: impl Serialize + Clone) -> bool {
    let opens = matches!(
        event,
        "trail:begin" | "gesture:hint-show" | "gesture:toast" | "gesture:hint-preview"
    );
    let (create, reposition) = {
        let overlay = app.state::<Overlay>();
        let mut state = overlay.0.lock().unwrap();
        if matches!(state.phase, Phase::Absent | Phase::Closing)
            && !opens
            && state.pending.is_empty()
        {
            return false;
        }
        if event == "gesture:hint-preview:hide" && !state.preview_open {
            return false;
        }
        match event {
            "trail:begin" => state.stroke_active = true,
            "trail:end" => state.stroke_active = false,
            "gesture:hint-preview" => state.preview_open = true,
            "gesture:hint-preview:hide" => state.preview_open = false,
            _ => {}
        }
        state.last_event = Some(Instant::now());
        if matches!(state.phase, Phase::Ready) {
            // 持锁发送，保证 ready 刷出的冷启动事件先于后续事件。
            if app.emit_to(LABEL, event, payload).is_err() {
                return false;
            }
            (None, opens)
        } else {
            if let Ok(payload) = serde_json::to_value(payload) {
                if event == "gesture:hint-preview"
                    && state.pending.last().is_some_and(|p| p.event == event)
                {
                    state.pending.pop();
                }
                if state.pending.len() >= MAX_PENDING_EVENTS {
                    if event == "trail:points" {
                        return false;
                    }
                    if let Some(i) = state.pending.iter().position(|p| p.event == "trail:points") {
                        state.pending.remove(i);
                    } else {
                        state.pending.remove(0);
                    }
                }
                state.pending.push(Pending { event, payload });
            } else {
                return false;
            }
            let create = matches!(state.phase, Phase::Absent).then(|| state.start_loading());
            (create, false)
        }
    };
    if let Some(generation) = create {
        request_create(app, generation);
    } else if reposition {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(win) = handle.get_webview_window(LABEL) {
                // 校正位置和层级会改变可见状态，要先记录
                #[cfg(target_os = "macos")]
                record_occlusion(&win, false);
                let _ = position(&handle, &win).and_then(|_| apply_z_order(&handle));
            }
        });
    }
    #[cfg(target_os = "macos")]
    if event == "trail:end" {
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if let Some(win) = handle.get_webview_window(LABEL) {
                record_occlusion(&win, true);
            }
        });
    }
    true
}

#[cfg(target_os = "macos")]
fn record_occlusion(win: &WebviewWindow, ended: bool) {
    use gesture_platform::diagnostics::{Event, record};
    if crate::native_window::occluded(win) {
        record(Event::OverlayOccluded { ended });
    }
}

pub fn show_preview(app: &AppHandle, hint: impl Serialize + Clone) {
    emit(app, "gesture:hint-preview", hint);
}

pub fn hide_preview(app: &AppHandle) {
    emit(app, "gesture:hint-preview:hide", ());
}

fn request_create(app: &AppHandle, generation: u32) {
    let handle = app.clone();
    // WebView2 initialization pumps Windows messages. Build off the invoking event/IPC
    // stack, then apply native flags on the UI thread before making the window visible.
    std::thread::spawn(move || {
        let built = create(&handle, generation);
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let initialized = built.and_then(|win| {
                position(&app, &win)?;
                win.set_ignore_cursor_events(true)?;
                // 必须在窗口显示前关闭，页面一旦被判为不可见再关就晚了
                #[cfg(target_os = "macos")]
                crate::native_window::disable_occlusion_detection(&win)?;
                no_activate(&win)
            });
            if let Err(error) = initialized {
                log::warn!("创建手势轨迹层失败: {error:#}");
                close(&app);
                return;
            }
            let overlay = app.state::<Overlay>();
            if let Phase::Loading {
                native_ready_at, ..
            } = &mut overlay.0.lock().unwrap().phase
            {
                *native_ready_at = Some(Instant::now());
            }
            show_when_ready(&app, generation);
            arm_load_timeout(&app);
        });
    });
}

fn create(app: &AppHandle, generation: u32) -> Result<WebviewWindow> {
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == LABEL)
        .context("找不到 overlay 窗口配置")?;
    let win = tauri::WebviewWindowBuilder::from_config(app, config)?
        .visible(false)
        .focused(false)
        .focusable(false)
        .initialization_script(format!(
            "window.__nextGesturesOverlayGeneration = {generation}"
        ))
        .build()?;
    Ok(win)
}

#[tauri::command]
pub fn overlay_ready(window: WebviewWindow, generation: u32) {
    if window.label() != LABEL {
        return;
    }
    let app = window.app_handle();
    let overlay = app.state::<Overlay>();
    {
        let mut state = overlay.0.lock().unwrap();
        if state.generation != generation {
            return;
        }
        if let Phase::Loading {
            listeners_ready, ..
        } = &mut state.phase
        {
            *listeners_ready = true;
        }
    }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || show_when_ready(&handle, generation));
}

fn show_when_ready(app: &AppHandle, generation: u32) {
    let overlay = app.state::<Overlay>();
    let ready_to_show = |state: &Lifecycle| {
        state.generation == generation
            && matches!(
                state.phase,
                Phase::Loading {
                    native_ready_at: Some(_),
                    listeners_ready: true
                }
            )
    };
    if !ready_to_show(&overlay.0.lock().unwrap()) {
        return;
    }
    let Some(win) = app.get_webview_window(LABEL) else {
        return;
    };
    // Set Z order first because it may change native style flags.
    if let Err(error) = apply_z_order(app).and_then(|_| win.show().map_err(Into::into)) {
        log::warn!("显示手势轨迹层失败: {error:#}");
        close(app);
        return;
    }
    let mut state = overlay.0.lock().unwrap();
    if !ready_to_show(&state) {
        return;
    }
    state.phase = Phase::Ready;
    state.last_event = Some(Instant::now());
    gesture_platform::diagnostics::record(gesture_platform::diagnostics::Event::OverlayReady);
    let pending = std::mem::take(&mut state.pending);
    let _ = app.emit_to(LABEL, "overlay:replay", &pending);
    drop(state);
    arm_idle(app, generation, IDLE_TIMEOUT);
}

#[derive(Debug, PartialEq)]
enum Idle {
    Stop,
    Wait(Duration),
    Release,
}

fn arm_idle(app: &AppHandle, generation: u32, delay: Duration) {
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(delay).await;
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let overlay = app.state::<Overlay>();
            let step = overlay.0.lock().unwrap().idle_step(generation, Instant::now());
            match step {
                Idle::Stop => {}
                Idle::Wait(remaining) => arm_idle(&app, generation, remaining),
                // New events during destruction are replayed by on_destroyed.
                Idle::Release => destroy_window(&app),
            }
        });
    });
}

fn arm_load_timeout(app: &AppHandle) {
    let overlay = app.state::<Overlay>();
    let mut state = overlay.0.lock().unwrap();
    let Some(deadline) = state.deadline() else {
        return;
    };
    if state.timer_running {
        return;
    }
    state.timer_running = true;
    drop(state);
    let handle = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || {
            let overlay = app.state::<Overlay>();
            let mut state = overlay.0.lock().unwrap();
            state.timer_running = false;
            let expired = state.deadline().is_some_and(|at| at <= Instant::now());
            if expired {
                state.phase = Phase::Closing;
                state.stroke_active = false;
                state.pending = Vec::new();
                state.preview_open = false;
            }
            drop(state);
            if expired {
                destroy_window(&app);
            } else {
                arm_load_timeout(&app);
            }
        });
    });
}

fn close(app: &AppHandle) {
    let overlay = app.state::<Overlay>();
    {
        let mut state = overlay.0.lock().unwrap();
        state.phase = Phase::Closing;
        state.stroke_active = false;
        state.pending = Vec::new();
        state.preview_open = false;
    }
    destroy_window(app);
}

fn destroy_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window(LABEL) {
        let _ = win.hide();
        if let Err(error) = win.destroy() {
            log::warn!("关闭手势轨迹层失败: {error}");
        }
    } else {
        on_destroyed(app);
    }
}

/// 在 Tauri 清理旧标签之后执行，避免与同名的新 WebView 窗口冲突。
pub fn on_destroyed(app: &AppHandle) {
    gesture_platform::diagnostics::record(gesture_platform::diagnostics::Event::OverlayClosed);
    let overlay = app.state::<Overlay>();
    let create = {
        let mut state = overlay.0.lock().unwrap();
        state.phase = Phase::Absent;
        let reopen = std::mem::take(&mut state.reopen);
        if state.pending.is_empty() && !reopen {
            state.stroke_active = false;
            state.preview_open = false;
            None
        } else {
            Some(state.start_loading())
        }
    };
    if let Some(generation) = create {
        request_create(app, generation);
    }
}

/// 每次手势开始前校正位置。显示器休眠或分辨率变化可能挪动窗口。
#[cfg(windows)]
fn position(app: &AppHandle, win: &WebviewWindow) -> Result<()> {
    let bounds = virtual_bounds(app)?;
    let want_pos = PhysicalPosition::new(bounds.x, bounds.y);
    let want_size = PhysicalSize::new(bounds.w, bounds.h);
    if win.outer_position().ok() != Some(want_pos) {
        win.set_position(want_pos)?;
    }
    if win.outer_size().ok() != Some(want_size) {
        win.set_size(want_size)?;
    }
    Ok(())
}

#[cfg(target_os = "macos")]
fn position(app: &AppHandle, win: &WebviewWindow) -> Result<()> {
    let bounds = virtual_bounds(app)?;
    // AppKit and the mouse hook both use screen points, even across mixed-DPI displays.
    if crate::native_window::frame(win).ok() != Some(bounds) {
        crate::native_window::set_frame(win, bounds)?;
    }
    Ok(())
}

/// 「触发提示置顶显示」设置项，未加载配置时按默认开启处理
fn topmost_enabled(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .map(|s| s.config.read().unwrap().settings.gesture_hint_topmost)
        .unwrap_or(true)
}

/// 按设置重新声明 overlay 的 Z 序；手势开始、弹提示、设置保存时调用。
///
/// 不能只靠 `set_always_on_top(true)`：tao 只在内部标志变化时才调用 SetWindowPos，
/// 标志一直是 true 时它是空操作。而 explorer、全屏程序、其它后创建的置顶窗口
/// 都会把 overlay 压到下面（甚至被 SetWindowPos(HWND_NOTOPMOST) 打掉置顶），
/// 之后提示就只能在桌面上看到。所以每次都直接 SetWindowPos(HWND_TOPMOST) 提到置顶序列最上面。
pub fn apply_z_order(app: &AppHandle) -> Result<()> {
    let Some(win) = app.get_webview_window(LABEL) else {
        return Ok(());
    };
    let on_top = topmost_enabled(app);
    // 先同步 tao 的内部标志：它在任何标志变化时都会按标志重写 GWL_EXSTYLE，标志不对会把置顶改回去
    win.set_always_on_top(on_top)?;
    // tao 的窗口操作是投递到主线程执行的，这里同样投递过去，保证排在它后面
    let w = win.clone();
    win.run_on_main_thread(move || {
        let _ = no_activate(&w);
        let _ = raise(&w, on_top);
    })?;
    Ok(())
}

pub fn size(app: &AppHandle) -> (u32, u32) {
    virtual_bounds(app)
        .map(|b| (b.w, b.h))
        .unwrap_or((1920, 1080))
}

#[derive(Clone, Copy, Serialize)]
pub struct HintPlacement {
    bounds: Rect,
    coordinates_in_screen_points: bool,
}

/// 坐标以虚拟桌面左上角为原点，单位与鼠标事件一致。
pub fn gesture_geometry(app: &AppHandle, point: (i32, i32)) -> ([i32; 2], Option<HintPlacement>) {
    let Ok(monitors) = monitor_bounds(app) else {
        return ([0, 0], None);
    };
    let Ok(desktop) = union_bounds(monitors.iter().copied()) else {
        return ([0, 0], None);
    };
    let placement = monitors
        .into_iter()
        .find(|bounds| bounds.contains(point))
        .map(|bounds| HintPlacement {
            bounds: Rect {
                x: bounds.x - desktop.x,
                y: bounds.y - desktop.y,
                ..bounds
            },
            coordinates_in_screen_points: cfg!(target_os = "macos"),
        });
    ([desktop.x, desktop.y], placement)
}

fn virtual_bounds(app: &AppHandle) -> Result<Rect> {
    union_bounds(monitor_bounds(app)?.into_iter())
}

#[cfg(target_os = "macos")]
fn monitor_bounds(app: &AppHandle) -> Result<Vec<Rect>> {
    let bounds_on_main = || {
        Ok(gesture_platform::capture::monitors()?
            .into_iter()
            .map(|monitor| monitor.bounds)
            .collect())
    };

    if objc2::MainThreadMarker::new().is_some() {
        bounds_on_main()
    } else {
        crate::native_window::on_main(app, bounds_on_main)
    }
}

#[cfg(windows)]
fn monitor_bounds(app: &AppHandle) -> Result<Vec<Rect>> {
    Ok(app
        .available_monitors()?
        .iter()
        .map(|monitor| Rect {
            x: monitor.position().x,
            y: monitor.position().y,
            w: monitor.size().width,
            h: monitor.size().height,
        })
        .collect())
}

fn union_bounds(monitors: impl Iterator<Item = Rect>) -> Result<Rect> {
    let bounds = monitors
        .map(|b| (b.x, b.y, b.right(), b.bottom()))
        .reduce(|a, b| (a.0.min(b.0), a.1.min(b.1), a.2.max(b.2), a.3.max(b.3)));
    let (left, top, right, bottom) = bounds.context(i18n::t("b.ov.noMonitor"))?;
    Rect::from_edges(left, top, right, bottom).context(i18n::t("b.ov.badBounds"))
}

#[cfg(windows)]
fn no_activate(win: &tauri::WebviewWindow) -> Result<()> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        GWL_EXSTYLE, GetWindowLongPtrW, SetWindowLongPtrW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
    };
    let hwnd = HWND(win.hwnd()?.0 as *mut std::ffi::c_void);
    let want = WS_EX_NOACTIVATE.0 as isize | WS_EX_TOOLWINDOW.0 as isize;
    unsafe {
        // tao 改任何窗口标志时都会按自己的标志重写扩展样式，这两位会丢，需要补回
        let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
        if ex & want != want {
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, ex | want);
        }
    }
    Ok(())
}

/// 开启时提到置顶序列最上面；关闭时降为普通窗口（已是普通窗口则不改变 Z 序）。
/// SWP_NOACTIVATE 保证不抢焦点。
#[cfg(windows)]
fn raise(win: &tauri::WebviewWindow, on_top: bool) -> Result<()> {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::{
        HWND_NOTOPMOST, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE,
        SetWindowPos,
    };
    let hwnd = HWND(win.hwnd()?.0 as *mut std::ffi::c_void);
    let after = if on_top { HWND_TOPMOST } else { HWND_NOTOPMOST };
    unsafe {
        SetWindowPos(
            hwnd,
            Some(after),
            0,
            0,
            0,
            0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER,
        )?;
    }
    Ok(())
}

#[cfg(not(windows))]
fn no_activate(_win: &tauri::WebviewWindow) -> Result<()> {
    Ok(())
}

#[cfg(not(windows))]
fn raise(_win: &tauri::WebviewWindow, _on_top: bool) -> Result<()> {
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // npm run build, then cargo test -p next-gestures --features tauri/custom-protocol
    // overlay_idle_smoke -- --ignored --nocapture
    #[cfg(windows)]
    #[test]
    #[ignore = "requires an interactive Windows desktop and built frontend"]
    fn overlay_idle_smoke() {
        let mut context = tauri::generate_context!();
        context.config_mut().identifier = "com.nextgestures.overlay-smoke".into();
        context.config_mut().build.dev_url = None;
        let app = tauri::Builder::default()
            .any_thread()
            .manage(Overlay::default())
            .invoke_handler(tauri::generate_handler![overlay_ready])
            .setup(|app| {
                let handle = app.handle().clone();
                pointer_activity(&handle);
                std::thread::spawn(move || {
                    let start = Instant::now();
                    let mut step = 0;
                    while start.elapsed() < IDLE_TIMEOUT + Duration::from_secs(50) {
                        std::thread::sleep(Duration::from_millis(200));
                        let overlay = handle.state::<Overlay>();
                        let state = overlay.0.lock().unwrap();
                        match (step, &state.phase) {
                            (0, Phase::Ready) => {
                                eprintln!("ready {:?} pid={}", start.elapsed(), std::process::id());
                                step = 1;
                            }
                            (1, Phase::Absent) => {
                                drop(state);
                                eprintln!("released {:?}", start.elapsed());
                                if start.elapsed() < IDLE_TIMEOUT {
                                    break;
                                }
                                std::thread::sleep(Duration::from_secs(10));
                                pointer_activity(&handle);
                                step = 2;
                            }
                            (2, Phase::Ready) if state.generation == 2 => {
                                drop(state);
                                let gesture = Instant::now();
                                // Simulate the first gesture after the pointer woke the overlay.
                                emit(&handle, "trail:begin", serde_json::json!({
                                    "origin": [0, 0], "show_trail": false, "id": 1,
                                    "width": 3, "color": "#ffffff", "hint_font_size": 18
                                }));
                                emit(&handle, "trail:end", ());
                                let state = overlay.0.lock().unwrap();
                                if !state.pending.is_empty() || state.generation != 2 {
                                    break;
                                }
                                drop(state);
                                eprintln!("reopened {:?}, dispatch {:?}", start.elapsed(), gesture.elapsed());
                                handle.exit(0);
                                return;
                            }
                            _ => {}
                        }
                    }
                    handle.exit(1);
                });
                Ok(())
            })
            .build(context)
            .unwrap();
        let code = app.run_return(|app, event| match event {
            tauri::RunEvent::ExitRequested { code: None, api, .. } => api.prevent_exit(),
            tauri::RunEvent::WindowEvent {
                label, event: tauri::WindowEvent::Destroyed, ..
            } if label == LABEL => on_destroyed(app),
            _ => {}
        });
        assert_eq!(code, 0);
    }

    #[test]
    fn auto_wakes_once_and_keeps_active_pointer_warm_without_delaying_refresh() {
        let mut state = Lifecycle::default();
        let now = Instant::now();
        assert_eq!(state.pointer_activity(now), Some(1));
        assert_eq!(state.pointer_activity(now), None);
        state.phase = Phase::Ready;
        state.last_event = Some(now);
        let later = now + IDLE_TIMEOUT;
        assert_eq!(state.pointer_activity(later), None);
        assert_eq!(state.idle_step(1, later), Idle::Wait(IDLE_TIMEOUT));
        state.stale = true;
        assert_eq!(state.refresh_step(later), Refresh::Rebuild);
    }

    #[test]
    fn modes_control_release_and_wake_during_close() {
        let now = Instant::now();
        let mut state = Lifecycle { mode: TrailMode::Resident, phase: Phase::Ready, ..Default::default() };
        assert_eq!(state.idle_step(0, now), Idle::Wait(IDLE_TIMEOUT));
        state.mode = TrailMode::Economy;
        assert_eq!(state.idle_step(0, now), Idle::Release);
        assert_eq!(state.pointer_activity(now), None);
        assert!(!state.reopen);
        state.mode = TrailMode::Auto;
        assert_eq!(state.pointer_activity(now), None);
        assert!(state.reopen);
    }

    #[test]
    fn idle_timer_respects_new_events_and_replacements() {
        let now = Instant::now();
        let mut state = Lifecycle {
            phase: Phase::Ready,
            generation: 2,
            last_event: Some(now),
            ..Default::default()
        };
        assert_eq!(state.idle_step(2, now), Idle::Wait(IDLE_TIMEOUT));
        let later = now + IDLE_TIMEOUT;
        assert_eq!(state.idle_step(1, later), Idle::Stop);
        state.stroke_active = true;
        assert_eq!(state.idle_step(2, later), Idle::Wait(IDLE_TIMEOUT));
        state.stroke_active = false;
        state.preview_open = true;
        assert_eq!(state.idle_step(2, later), Idle::Wait(IDLE_TIMEOUT));
        state.preview_open = false;
        assert_eq!(state.idle_step(2, later), Idle::Release);
        assert!(!state.reopen && matches!(state.phase, Phase::Closing));
        assert_eq!(state.idle_step(2, later), Idle::Stop);
    }

    #[test]
    fn refresh_waits_for_idle_then_rebuilds_once() {
        let now = Instant::now();
        let mut state = Lifecycle {
            phase: Phase::Ready,
            stale: true,
            last_event: Some(now),
            ..Default::default()
        };
        assert_eq!(state.refresh_step(now), Refresh::Wait);
        state.preview_open = true;
        assert_eq!(state.refresh_step(now + REFRESH_IDLE), Refresh::Wait);
        state.preview_open = false;
        assert_eq!(state.refresh_step(now + REFRESH_IDLE), Refresh::Rebuild);
        assert!(state.reopen && matches!(state.phase, Phase::Closing));
        assert_eq!(state.refresh_step(now + REFRESH_IDLE), Refresh::Done);
    }

    #[test]
    fn refresh_waits_for_loading_and_skips_missing_window() {
        let now = Instant::now();
        let mut state = Lifecycle { stale: true, ..Default::default() };
        state.start_loading();
        assert_eq!(state.refresh_step(now), Refresh::Wait);
        assert!(state.stale);
        state.phase = Phase::Absent;
        assert_eq!(state.refresh_step(now), Refresh::Done);
        assert!(!state.stale && !state.reopen);
    }
}
