use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use std::time::Duration;

use anyhow::{Context, Result, ensure};
use gesture_platform::capture::{self, Element, Frame, Monitor, Rect, WindowBounds};
use gesture_platform::{input, input_guard};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::feedback::grab;
use crate::i18n;
use crate::native_window::{self, Level};

#[cfg(windows)]
mod shared;

#[cfg(target_os = "macos")]
pub mod diagnostics;

macro_rules! trace {
    ($($arg:tt)*) => {
        #[cfg(target_os = "macos")]
        diagnostics::write(format_args!($($arg)*))
    };
}

#[derive(Clone, Copy)]
pub struct Area {
    pub monitor: Monitor,
    pub rect: Rect,
}

#[derive(Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Screenshot,
    Record,
}

struct Display {
    monitor: Monitor,
    /// Label of the selection window serving this display.
    label: String,
    frame: Option<Arc<Frame>>,
    ready: bool,
}

struct Session {
    id: u32,
    mode: Mode,
    displays: Vec<Display>,
    windows: Vec<WindowBounds>,
    editing: Option<u32>,
    pin_requested: bool,
    started: bool,
    /// False while a shortcut key is still held; windows are shown only after release.
    released: bool,
}

/// A selection window kept alive between sessions so F1 does not pay for WebView2 startup.
struct Slot {
    label: String,
    monitor: Monitor,
    /// The page has loaded (or reloaded) and is waiting for `capture:start`.
    idle: bool,
}

/// Lock order: `session` before `pool`.
#[derive(Default)]
pub struct Capture {
    session: Mutex<Option<Session>>,
    pool: Mutex<Vec<Slot>>,
}

static NEXT: AtomicU32 = AtomicU32::new(1);
static NEXT_WINDOW: AtomicU32 = AtomicU32::new(1);
static ELEMENTS_BUSY: AtomicBool = AtomicBool::new(false);

fn new_label() -> String {
    format!("capture-w{}", NEXT_WINDOW.fetch_add(1, Ordering::Relaxed))
}

/// Builds a hidden selection window on the main thread.
fn build_window(app: &AppHandle, label: &str, monitor: Monitor) -> Result<WebviewWindow> {
    let window = WebviewWindowBuilder::new(app, label, WebviewUrl::App("capture.html".into()))
        .title(i18n::t("b.cap.selTitle"))
        .visible(false)
        .focused(false)
        .transparent(true)
        .decorations(false)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .build()?;
    native_window::configure(&window, Level::Capture)?;
    native_window::set_frame(&window, monitor.bounds)?;
    Ok(window)
}

/// Loads one idle selection window per display in the background.
pub fn prewarm(app: &AppHandle) {
    let handle = app.clone();
    std::thread::spawn(move || {
        let owner = handle.clone();
        let result = native_window::on_main(&handle, move || {
            let monitors = capture::monitors()?;
            let state = owner.state::<Capture>();
            let (create, stale) = {
                let mut pool = state.pool.lock().unwrap();
                let stale: Vec<String> = pool
                    .iter()
                    .filter(|slot| slot.idle && !monitors.contains(&slot.monitor))
                    .map(|slot| slot.label.clone())
                    .collect();
                pool.retain(|slot| !stale.contains(&slot.label));
                let create: Vec<(String, Monitor)> = monitors
                    .iter()
                    .filter(|monitor| !pool.iter().any(|slot| slot.monitor == **monitor))
                    .map(|monitor| (new_label(), *monitor))
                    .collect();
                for (label, monitor) in &create {
                    pool.push(Slot {
                        label: label.clone(),
                        monitor: *monitor,
                        idle: false,
                    });
                }
                (create, stale)
            };
            for label in stale {
                if let Some(window) = owner.get_webview_window(&label) {
                    let _destroy = window.destroy();
                    trace!("destroy stale {} ok={}", window.label(), _destroy.is_ok());
                }
            }
            for (label, monitor) in create {
                if let Err(error) = build_window(&owner, &label, monitor) {
                    state
                        .pool
                        .lock()
                        .unwrap()
                        .retain(|slot| slot.label != label);
                    return Err(error);
                }
            }
            Ok(())
        });
        if let Err(error) = result {
            log::warn!("预热截图窗口失败: {error:#}");
        }
    });
}

pub fn screenshot(app: AppHandle) {
    spawn(app, Mode::Screenshot, true);
}

/// Starts preparing a screenshot while the shortcut is still held.
/// The selection appears once [`release`] is called with `ok = true`.
pub fn screenshot_on_release(app: AppHandle) -> Option<u32> {
    spawn(app, Mode::Screenshot, false)
}

pub fn record(app: AppHandle) {
    start(app, true);
}

/// 返回 false 表示没能开始，不会再有结束回调
pub fn start(app: AppHandle, video: bool) -> bool {
    if !video {
        return spawn(app, Mode::Screenshot, true).is_some();
    }
    if let Err(error) = crate::recorder::begin_selection(&app) {
        crate::engine::toast(
            &app,
            &i18n::t_with("b.cap.recFailed", &[("error", &error.to_string())]),
        );
        return false;
    }
    spawn(app, Mode::Record, true).is_some()
}

fn spawn(app: AppHandle, mode: Mode, released: bool) -> Option<u32> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    {
        let state = app.state::<Capture>();
        let mut current = state.session.lock().unwrap();
        if let Some(active) = current.as_ref() {
            if mode == Mode::Record {
                crate::recorder::cancel_selection();
            }
            if active.mode != mode {
                crate::engine::toast(&app, i18n::t("b.cap.openAlready"));
            }
            return None;
        }
        trace!("sid={id} create screenshot={} wait_shortcut={}", mode == Mode::Screenshot, !released);
        *current = Some(Session {
            id,
            mode,
            displays: Vec::new(),
            windows: Vec::new(),
            editing: None,
            pin_requested: false,
            started: false,
            released,
        });
        input_guard::set_gestures_suspended(true);
    }
    std::thread::spawn(move || {
        trace!("sid={id} prepare");
        if let Err(error) = prepare(&app, id, mode) {
            abort(&app, id, "prepare_error");
            report(&app, mode, error);
        }
    });
    Some(id)
}

/// Called once the shortcut that started session `id` is released (`ok`) or abandoned.
pub fn release(app: &AppHandle, id: u32, ok: bool) {
    let owner = app.clone();
    let result = native_window::on_main(app, move || {
        trace!("sid={id} shortcut_release ok={ok}");
        if !ok {
            abort(&owner, id, "shortcut_abandoned");
            return Ok(());
        }
        {
            let state = owner.state::<Capture>();
            let mut current = state.session.lock().unwrap();
            let Some(active) = current.as_mut().filter(|active| active.id == id) else {
                return Ok(());
            };
            active.released = true;
        }
        try_show(&owner, id)
    });
    if let Err(error) = result {
        abort(app, id, "release_error");
        report(app, Mode::Screenshot, error);
    }
}

fn report(app: &AppHandle, mode: Mode, error: anyhow::Error) {
    let key = if mode == Mode::Screenshot {
        "b.cap.shotFailed"
    } else {
        "b.cap.recFailed"
    };
    log::warn!("{key}: {error:#}");
    crate::engine::toast(app, &i18n::t_with(key, &[("error", &error.to_string())]));
}

struct RestoreOverlay(Option<WebviewWindow>);
impl Drop for RestoreOverlay {
    fn drop(&mut self) {
        if let Some(window) = self.0.take() {
            let restore = window.clone();
            let _ = window.run_on_main_thread(move || {
                let _ = restore.show();
                let _ = crate::overlay::apply_z_order(restore.app_handle());
            });
        }
    }
}

/// Waits until the desktop composition no longer contains the window hidden just before.
fn wait_for_composition() {
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Graphics::Dwm::DwmFlush;
        // The first flush may complete the frame already in flight; the second one is
        // composed after the hide has been processed.
        if DwmFlush().is_ok() && DwmFlush().is_ok() {
            return;
        }
    }
    std::thread::sleep(Duration::from_millis(80));
}

fn prepare(app: &AppHandle, id: u32, mode: Mode) -> Result<()> {
    #[cfg(target_os = "macos")]
    if mode == Mode::Screenshot && !gesture_platform::permissions::screen_capture_allowed() {
        let _ = gesture_platform::permissions::request_screen_capture();
        let allowed = gesture_platform::permissions::screen_capture_allowed();
        trace!("sid={id} screen_capture_permission after_request={allowed}");
        ensure!(allowed, i18n::t("b.cap.needPerm"));
    }
    let handle = app.clone();
    let (monitors, restore) = native_window::on_main(app, move || {
        let monitors = capture::monitors()?;
        let overlay = handle
            .get_webview_window(crate::overlay::LABEL)
            .filter(|window| mode == Mode::Screenshot && window.is_visible().unwrap_or(false));
        if let Some(window) = &overlay {
            window.hide()?;
        }
        Ok((monitors, RestoreOverlay(overlay)))
    })?;
    ensure!(!monitors.is_empty(), i18n::t("b.pin.noMonitor"));
    if restore.0.is_some() {
        wait_for_composition();
    }
    trace!("sid={id} monitors={} acquiring_frames", monitors.len());
    let windows = capture::windows();
    let freeze = mode == Mode::Screenshot
        && !app.state::<crate::AppState>().config.read().unwrap().settings.screenshot.live_capture;
    let frames = std::thread::scope(|scope| {
        monitors
            .iter()
            .map(|&monitor| {
                scope.spawn(move || -> Result<Option<Arc<Frame>>> {
                    let frame = freeze
                        .then(|| capture::capture(monitor))
                        .transpose()?;
                    Ok(frame.map(Arc::new))
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|task| {
                task.join()
                    .map_err(|_| anyhow::anyhow!(i18n::t("b.cap.threadDied")))?
            })
            .collect::<Result<Vec<_>>>()
    })?;
    drop(restore);
    let handle = app.clone();
    native_window::on_main(app, move || {
        let state = handle.state::<Capture>();
        // Reuse an idle window per display; anything else in the pool is outdated.
        let (reuse, create, stale) = {
            let mut current = state.session.lock().unwrap();
            let active = current
                .as_mut()
                .filter(|active| active.id == id)
                .context(i18n::t("b.cap.selClosed"))?;
            let mut pool = state.pool.lock().unwrap();
            let mut reuse = Vec::new();
            let mut create = Vec::new();
            let mut assigned = Vec::new();
            for (monitor, frame) in monitors.iter().zip(frames) {
                let label = match pool
                    .iter_mut()
                    .find(|slot| slot.idle && slot.monitor == *monitor)
                {
                    Some(slot) => {
                        slot.idle = false;
                        reuse.push((slot.label.clone(), *monitor));
                        slot.label.clone()
                    }
                    None => {
                        let label = new_label();
                        create.push((label.clone(), *monitor));
                        label
                    }
                };
                assigned.push(label.clone());
                active.displays.push(Display {
                    monitor: *monitor,
                    label,
                    frame,
                    ready: false,
                });
            }
            let stale: Vec<String> = pool
                .iter()
                .filter(|slot| !assigned.contains(&slot.label))
                .map(|slot| slot.label.clone())
                .collect();
            pool.retain(|slot| assigned.contains(&slot.label));
            for (label, monitor) in &create {
                pool.push(Slot {
                    label: label.clone(),
                    monitor: *monitor,
                    idle: false,
                });
            }
            active.windows = windows;
            (reuse, create, stale)
        };
        trace!("sid={id} prepared reuse={} create={}", reuse.len(), create.len());
        for label in stale {
            if let Some(window) = handle.get_webview_window(&label) {
                let _destroy = window.destroy();
                trace!("destroy stale {} ok={}", window.label(), _destroy.is_ok());
            }
        }
        for (label, monitor) in reuse {
            let window = handle
                .get_webview_window(&label)
                .context(i18n::t("b.cap.selWinClosed"))?;
            native_window::set_frame(&window, monitor.bounds)?;
            window.emit_to(
                tauri::EventTarget::webview_window(&label),
                "capture:start",
                (),
            )?;
        }
        for (label, monitor) in create {
            build_window(&handle, &label, monitor)?;
        }
        Ok(())
    })?;
    let handle = app.clone();
    std::thread::spawn(move || {
        let started = std::time::Instant::now();
        loop {
            std::thread::sleep(Duration::from_millis(750));
            let owner = handle.clone();
            let check = native_window::on_main(&handle, move || {
                let state = owner.state::<Capture>();
                let (ready, expected) = {
                    let current = state.session.lock().unwrap();
                    let Some(active) = current.as_ref().filter(|active| active.id == id) else {
                        return Ok(false);
                    };
                    (
                        active.started,
                        active
                            .displays
                            .iter()
                            .map(|display| display.monitor)
                            .collect::<Vec<_>>(),
                    )
                };
                let timeout = !ready && started.elapsed() >= Duration::from_secs(10);
                let error = if timeout {
                    Some(anyhow::anyhow!(i18n::t("b.cap.selTimeout")))
                } else if capture::monitors().ok().as_ref() != Some(&expected) {
                    Some(anyhow::anyhow!(i18n::t("b.cap.layoutChanged")))
                } else {
                    None
                };
                if let Some(error) = error {
                    abort(&owner, id, if timeout { "timeout" } else { "layout" });
                    report(&owner, mode, error);
                    return Ok(false);
                }
                Ok(true)
            });
            if !matches!(check, Ok(true)) {
                break;
            }
        }
    });
    Ok(())
}

fn finish(app: &AppHandle, id: u32, reason: &str) -> Option<Mode> {
    trace!("sid={id} finish reason={reason}");
    let state = app.state::<Capture>();
    let active = {
        let mut current = state.session.lock().unwrap();
        if current.as_ref()?.id != id {
            return None;
        }
        let active = current.take()?;
        input_guard::set_gestures_suspended(false);
        active
    };
    #[cfg(windows)]
    {
        let labels: Vec<String> = active.displays.iter().map(|d| d.label.clone()).collect();
        let _ = app.run_on_main_thread(move || {
            for label in labels {
                shared::release(&label);
            }
        });
    }
    let mut monitors_changed = false;
    for display in active.displays {
        let Some(window) = app.get_webview_window(&display.label) else {
            monitors_changed = true;
            continue;
        };
        let _hidden = window.hide();
        trace!("sid={id} hide {} ok={}", display.label, _hidden.is_ok());
        let pooled = {
            let mut pool = state.pool.lock().unwrap();
            match pool.iter_mut().find(|slot| slot.label == display.label) {
                Some(slot) => {
                    slot.idle = false;
                    true
                }
                None => false,
            }
        };
        // Reloading resets the page; it reports back through `capture_attach` when idle again.
        let reloaded = pooled && window.reload().is_ok();
        trace!("sid={id} {} pooled={pooled} reloaded={reloaded}", display.label);
        if !reloaded {
            state
                .pool
                .lock()
                .unwrap()
                .retain(|slot| slot.label != display.label);
            let _destroy = window.destroy();
            trace!("destroy {} ok={}", window.label(), _destroy.is_ok());
            monitors_changed = true;
        }
    }
    if monitors_changed {
        prewarm(app);
    }
    trace!("sid={id} cleanup complete");
    match active.mode {
        Mode::Screenshot => grab::ended(app, grab::Kind::Image),
        // 选好录屏区域后由录屏流程接着处理
        Mode::Record if reason != "record" => grab::ended(app, grab::Kind::Video),
        Mode::Record => {}
    }
    Some(active.mode)
}

fn abort(app: &AppHandle, id: u32, reason: &str) {
    trace!("sid={id} abort reason={reason}");
    if finish(app, id, reason) == Some(Mode::Record) {
        crate::recorder::cancel_selection();
    }
}

pub fn on_destroyed(app: &AppHandle, label: &str) {
    let state = app.state::<Capture>();
    let id = state
        .session
        .lock()
        .unwrap()
        .as_ref()
        .filter(|active| active.displays.iter().any(|d| d.label == label))
        .map(|active| active.id);
    state
        .pool
        .lock()
        .unwrap()
        .retain(|slot| slot.label != label);
    trace!("on_destroyed {label} active={id:?}");
    if let Some(id) = id {
        abort(app, id, "window_destroyed");
    }
}

/// Resolves the calling window to `(session id, display id)`.
fn caller(window: &WebviewWindow) -> Result<(u32, u32)> {
    let state = window.state::<Capture>();
    let current = state.session.lock().unwrap();
    let active = current.as_ref().context(i18n::t("b.cap.selClosed"))?;
    let display = active
        .displays
        .iter()
        .find(|d| d.label == window.label())
        .context(i18n::t("b.cap.selClosed"))?;
    Ok((active.id, display.monitor.id))
}

fn display_label(active: &Session, display: u32) -> Option<String> {
    active
        .displays
        .iter()
        .find(|d| d.monitor.id == display)
        .map(|d| d.label.clone())
}

/// Called by every selection page once loaded. Returns true when a session is already
/// waiting for this window; otherwise the window becomes an idle pool member.
#[tauri::command]
pub fn capture_attach(window: WebviewWindow) -> bool {
    let state = window.state::<Capture>();
    let current = state.session.lock().unwrap();
    if current
        .as_ref()
        .is_some_and(|active| active.displays.iter().any(|d| d.label == window.label()))
    {
        return true;
    }
    let mut pool = state.pool.lock().unwrap();
    if let Some(slot) = pool.iter_mut().find(|slot| slot.label == window.label()) {
        slot.idle = true;
        trace!("idle {}", window.label());
    }
    false
}

pub fn request_pin(app: &AppHandle) -> Result<bool> {
    let target = {
        let state = app.state::<Capture>();
        let mut current = state.session.lock().unwrap();
        let Some(active) = current
            .as_mut()
            .filter(|active| active.mode == Mode::Screenshot)
        else {
            return Ok(false);
        };
        if active.editing.is_none() {
            active.pin_requested = true;
        }
        active
            .editing
            .and_then(|display| display_label(active, display))
    };
    if let Some(target) = target {
        app.emit_to(
            tauri::EventTarget::webview_window(target),
            "capture:pin",
            (),
        )?;
    }
    Ok(true)
}

#[derive(Serialize)]
pub struct Init {
    mode: Mode,
    monitor: Monitor,
    windows: Vec<WindowBounds>,
    frame_url: Option<String>,
}

#[tauri::command]
pub fn capture_init(window: WebviewWindow) -> Result<Init, String> {
    (|| -> Result<_> {
        let (id, index) = caller(&window)?;
        let state = window.state::<Capture>();
        let current = state.session.lock().unwrap();
        let active = current
            .as_ref()
            .filter(|active| active.id == id)
            .context(i18n::t("b.cap.selClosed"))?;
        let display = active
            .displays
            .iter()
            .find(|d| d.monitor.id == index)
            .context(i18n::t("b.cap.monitorGone"))?;
        Ok(Init {
            mode: active.mode,
            monitor: display.monitor,
            windows: active
                .windows
                .iter()
                .filter_map(|win| {
                    let clip = win.rect.intersection(display.monitor.bounds)?;
                    (clip.w >= 16 && clip.h >= 16).then_some(*win)
                })
                .collect(),
            frame_url: display
                .frame
                .as_ref()
                .map(|_| crate::image_io::url(&format!("frame/{id}/{index}"))),
        })
    })()
    .map_err(|e| e.to_string())
}

fn session_frame(window: &WebviewWindow) -> Option<Arc<Frame>> {
    let (id, index) = caller(window).ok()?;
    let state = window.state::<Capture>();
    let current = state.session.lock().unwrap();
    current
        .as_ref()
        .filter(|active| active.id == id)?
        .displays
        .iter()
        .find(|d| d.monitor.id == index)?
        .frame
        .clone()
}

/// Hands the frozen frame to the page through WebView2 shared memory, skipping the
/// custom protocol copy. Returns false when unavailable so the page falls back to `frame_url`.
#[tauri::command]
pub async fn capture_frame_shared(window: WebviewWindow) -> bool {
    #[cfg(windows)]
    {
        let Some(frame) = session_frame(&window) else {
            return false;
        };
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        let label = window.label().to_string();
        if window
            .with_webview(move |webview| {
                let _ = send.send(shared::post(label, &webview, &frame));
            })
            .is_err()
        {
            return false;
        }
        let result = tauri::async_runtime::spawn_blocking(move || receive.recv()).await;
        match result {
            Ok(Ok(Ok(()))) => true,
            Ok(Ok(Err(error))) => {
                log::warn!("共享内存传输截图失败，改用协议传输: {error:#}");
                false
            }
            _ => false,
        }
    }
    #[cfg(not(windows))]
    {
        let _ = window;
        false
    }
}

pub fn protocol_frame(
    app: &AppHandle,
    label: &str,
    path: &str,
) -> Option<tauri::http::Response<Vec<u8>>> {
    let state = app.state::<Capture>();
    let current = state.session.lock().unwrap();
    let active = current.as_ref()?;
    let display = active.displays.iter().find(|d| d.label == label)?;
    if path != format!("/frame/{}/{}", active.id, display.monitor.id) {
        return None;
    }
    Some(crate::image_io::frame_response(display.frame.as_ref()?))
}

/// Shows every selection window once all pages are painted and the shortcut is released.
/// Must run on the main thread.
fn try_show(owner: &AppHandle, id: u32) -> Result<()> {
    let displays = {
        let state = owner.state::<Capture>();
        let mut current = state.session.lock().unwrap();
        let Some(active) = current.as_mut().filter(|active| active.id == id) else {
            return Ok(());
        };
        if active.started
            || !active.released
            || active.displays.is_empty()
            || active.displays.iter().any(|d| !d.ready)
        {
            return Ok(());
        }
        active.started = true;
        active
            .displays
            .iter()
            .map(|d| (d.monitor, d.label.clone()))
            .collect::<Vec<_>>()
    };
    let monitors: Vec<Monitor> = displays.iter().map(|(monitor, _)| *monitor).collect();
    if capture::monitors()? != monitors {
        abort(owner, id, "layout");
        anyhow::bail!(i18n::t("b.cap.layoutChanged"));
    }
    let focused = native_window::near_monitor(&monitors, input::cursor_pos());
    for (monitor, label) in displays {
        let window = owner
            .get_webview_window(&label)
            .context(i18n::t("b.cap.selWinClosed"))?;
        window.show()?;
        trace!("sid={id} show {label}");
        native_window::configure(&window, Level::Capture)?;
        if focused == Some(monitor) {
            native_window::foreground(&window)?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn capture_ready(window: WebviewWindow) -> Result<(), String> {
    trace!("ready {}", window.label());
    let (id, index) = caller(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        {
            let state = owner.state::<Capture>();
            let mut current = state.session.lock().unwrap();
            let active = current
                .as_mut()
                .filter(|active| active.id == id)
                .context(i18n::t("b.cap.selClosed"))?;
            active
                .displays
                .iter_mut()
                .find(|d| d.monitor.id == index)
                .context(i18n::t("b.cap.monitorGone"))?
                .ready = true;
        }
        try_show(&owner, id)
    })
    .map_err(|e| {
        abort(&app, id, "ready_error");
        e.to_string()
    })
}

#[tauri::command]
pub async fn capture_elements(
    window: WebviewWindow,
    window_id: usize,
) -> Result<Option<Vec<Element>>, String> {
    let (id, _) = caller(&window).map_err(|e| e.to_string())?;
    let target = {
        let state = window.state::<Capture>();
        let current = state.session.lock().unwrap();
        current
            .as_ref()
            .filter(|active| active.id == id)
            .and_then(|active| active.windows.iter().find(|w| w.id == window_id).copied())
    };
    let Some(target) = target else {
        return Ok(Some(Vec::new()));
    };
    if ELEMENTS_BUSY.swap(true, Ordering::AcqRel) {
        return Ok(None);
    }
    tauri::async_runtime::spawn_blocking(move || {
        struct Finish;
        impl Drop for Finish {
            fn drop(&mut self) {
                ELEMENTS_BUSY.store(false, Ordering::Release);
            }
        }
        let _finish = Finish;
        capture::elements(target)
    })
    .await
    .map(Some)
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn capture_cancel(window: WebviewWindow) -> Result<(), String> {
    let (id, _) = caller(&window).map_err(|e| e.to_string())?;
    trace!("sid={id} capture_cancel {}", window.label());
    abort(window.app_handle(), id, "capture_cancel");
    Ok(())
}

fn active_area(window: &WebviewWindow, rect: Rect, mode: Mode) -> Result<(u32, Area)> {
    let (id, index) = caller(window)?;
    let state = window.state::<Capture>();
    let current = state.session.lock().unwrap();
    let active = current
        .as_ref()
        .filter(|active| active.id == id && active.mode == mode)
        .context(i18n::t("b.cap.selClosed"))?;
    let monitor = active
        .displays
        .iter()
        .find(|d| d.monitor.id == index)
        .context(i18n::t("b.cap.monitorGone"))?
        .monitor;
    ensure!(
        rect.intersection(monitor.bounds) == Some(rect) && rect.w >= 16 && rect.h >= 16,
        i18n::t("b.cap.tooSmall")
    );
    Ok((id, Area { monitor, rect }))
}

// Only the first selection takes a live snapshot. Keep the whole display so
// expanding the crop or editing a pin never samples a different moment.
#[tauri::command]
pub async fn capture_live_frame(
    window: WebviewWindow,
    rect: crate::image_io::WireRect,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || -> Result<String> {
        let (id, area) = active_area(&window, rect.into(), Mode::Screenshot)?;
        let monitor = area.monitor;
        let index = monitor.id;
        let app = window.app_handle();
        let overlay = window.clone();
        let exclusion = native_window::on_main(app, move || {
            ensure!(caller(&overlay)? == (id, index), i18n::t("b.cap.selClosed"));
            ensure!(session_frame(&overlay).is_none(), i18n::t("b.cap.editStarted"));
            #[cfg(target_os = "macos")]
            return native_window::window_number(&overlay);
            #[cfg(windows)]
            Ok(overlay.hide()?)
        })?;
        #[cfg(target_os = "macos")]
        let frame = capture::capture_excluding(monitor, exclusion)?;
        #[cfg(windows)]
        let frame = {
            let () = exclusion;
            wait_for_composition();
            let result = capture::capture(monitor);
            let overlay = window.clone();
            native_window::on_main(app, move || {
                ensure!(caller(&overlay)? == (id, index), i18n::t("b.cap.selClosed"));
                overlay.show()?;
                native_window::configure(&overlay, Level::Capture)?;
                native_window::foreground(&overlay)
            })?;
            result?
        };
        let state = window.state::<Capture>();
        let mut current = state.session.lock().unwrap();
        let display = current.as_mut()
            .filter(|s| s.id == id && s.editing.is_none())
            .and_then(|s| s.displays.iter_mut().find(|d| d.monitor == monitor))
            .context(i18n::t("b.cap.selClosed"))?;
        ensure!(display.frame.is_none(), i18n::t("b.cap.editStarted"));
        display.frame = Some(Arc::new(frame));
        trace!("sid={id} live frame display={index}");
        Ok(crate::image_io::url(&format!("frame/{id}/{index}")))
    }).await.map_err(|e| e.to_string())?.map_err(|e| e.to_string())
}

#[tauri::command]
pub fn capture_stage(
    window: WebviewWindow,
    rect: crate::image_io::WireRect,
) -> Result<bool, String> {
    trace!("capture_stage enter {}", window.label());
    (|| -> Result<_> {
        let (id, area) = active_area(&window, rect.into(), Mode::Screenshot)?;
        trace!("sid={id} capture_stage active {}", window.label());
        let state = window.state::<Capture>();
        let mut current = state.session.lock().unwrap();
        let active = current
            .as_mut()
            .filter(|s| s.id == id && s.editing.is_none())
            .context(i18n::t("b.cap.editStarted"))?;
        active.editing = Some(area.monitor.id);
        for display in &active.displays {
            if display.monitor.id != area.monitor.id {
                let _ = window.app_handle().emit_to(
                    tauri::EventTarget::webview_window(&display.label),
                    "capture:background",
                    (),
                );
            }
        }
        Ok(std::mem::take(&mut active.pin_requested))
    })()
    .inspect(|_pin| { trace!("capture_stage {} ok pin={_pin}", window.label()); })
    .map_err(|e| {
        trace!("capture_stage {} error", window.label());
        e.to_string()
    })
}

#[tauri::command]
pub async fn capture_done(
    window: WebviewWindow,
    rect: crate::image_io::WireRect,
) -> Result<(), String> {
    let (id, area) = active_area(&window, rect.into(), Mode::Record).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        ensure!(
            finish(&owner, id, "record") == Some(Mode::Record),
            i18n::t("b.cap.recSelClosed")
        );
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    if let Err(e) = crate::recorder::spawn(app.clone(), area) {
        crate::recorder::cancel_selection();
        grab::ended(&app, grab::Kind::Video);
        report(&app, Mode::Record, e);
    }
    Ok(())
}

/// 从反馈页发起的截图直接成为附件，不进剪贴板，也不弹保存框
fn attach(app: &AppHandle, upload: &crate::image_io::Upload) -> Result<bool> {
    if !grab::waiting(app, grab::Kind::Image) {
        return Ok(false);
    }
    let png = if upload.meta.action == "copy" {
        grab::encode_png(upload.rgba()?, upload.meta.w, upload.meta.h)?
    } else {
        upload.bytes.clone()
    };
    Ok(grab::deliver(app, grab::Kind::Image, "png", png))
}

#[tauri::command]
pub async fn capture_export(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let (id, display) = caller(&window).map_err(|e| e.to_string())?;
    let upload = crate::image_io::Upload::parse(request).map_err(|e| e.to_string())?;
    let (current_id, area) = active_area(
        &window,
        upload
            .meta
            .rect
            .context("缺少截图选区")
            .map_err(|e| e.to_string())?
            .into(),
        Mode::Screenshot,
    )
    .map_err(|e| e.to_string())?;
    {
        let state = window.state::<Capture>();
        let current = state.session.lock().unwrap();
        if !current
            .as_ref()
            .is_some_and(|s| s.id == current_id && s.editing == Some(display))
        {
            return Err(i18n::t("b.cap.editClosed").into());
        }
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        #[cfg(target_os = "macos")]
        let _action = match upload.meta.action.as_str() {
            a @ ("copy" | "pin" | "save") => a,
            _ => "invalid",
        }.to_owned();
        trace!("sid={id} export {_action}");
        match upload.meta.action.as_str() {
            "copy" | "save" if attach(&app, &upload)? => {}
            "pin" => {
                crate::pin::from_capture(&app, area, upload)?;
            }
            "copy" => {
                crate::image_io::copy(&window, &upload)?;
                #[cfg(target_os = "macos")]
                diagnostics::check_copy(id);
            }
            "save" => {
                if !crate::image_io::save(&window, &upload)? {
                    trace!("sid={id} save cancelled");
                    return Ok(());
                }
            }
            _ => anyhow::bail!("未知截图操作"),
        }
        trace!("sid={id} export {_action} ok");
        let owner = app.clone();
        native_window::on_main(&app, move || {
            finish(&owner, id, "export");
            Ok(())
        })?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| {
        trace!("sid={id} export error");
        e.to_string()
    })
}

#[tauri::command]
pub async fn capture_focus(window: WebviewWindow) -> Result<(), String> {
    let (id, _) = caller(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        let target = {
            let state = owner.state::<Capture>();
            let current = state.session.lock().unwrap();
            current
                .as_ref()
                .filter(|active| active.id == id)
                .and_then(|active| active.editing.and_then(|d| display_label(active, d)))
        };
        if let Some(label) = target
            && let Some(window) = owner.get_webview_window(&label)
        {
            native_window::foreground(&window)?;
        }
        Ok(())
    })
    .map_err(|e| e.to_string())
}
