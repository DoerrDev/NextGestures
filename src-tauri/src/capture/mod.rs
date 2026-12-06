use std::sync::{
    Mutex,
    atomic::{AtomicBool, AtomicU32, Ordering},
};
use std::time::Duration;

use anyhow::{Context, Result, ensure};
use gesture_platform::capture::{self, Element, Frame, Monitor, Rect, WindowBounds};
use gesture_platform::{input, input_guard};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::i18n;
use crate::native_window::{self, Level};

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
    frame: Option<Frame>,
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
}

#[derive(Default)]
pub struct Capture(Mutex<Option<Session>>);

static NEXT: AtomicU32 = AtomicU32::new(1);
static ELEMENTS_BUSY: AtomicBool = AtomicBool::new(false);

fn label(id: u32, display: u32) -> String {
    format!("capture-{id}-{display}")
}

pub fn screenshot(app: AppHandle) {
    spawn(app, Mode::Screenshot);
}

pub fn record(app: AppHandle) {
    if let Err(error) = crate::recorder::begin_selection(&app) {
        crate::engine::toast(&app, &i18n::t_with("b.cap.recFailed", &[("error", &error.to_string())]));
        return;
    }
    spawn(app, Mode::Record);
}

fn spawn(app: AppHandle, mode: Mode) {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    {
        let state = app.state::<Capture>();
        let mut current = state.0.lock().unwrap();
        if let Some(active) = current.as_ref() {
            if mode == Mode::Record {
                crate::recorder::cancel_selection();
            }
            if active.mode != mode {
                crate::engine::toast(&app, i18n::t("b.cap.openAlready"));
            }
            return;
        }
        *current = Some(Session {
            id,
            mode,
            displays: Vec::new(),
            windows: Vec::new(),
            editing: None,
            pin_requested: false,
            started: false,
        });
        input_guard::set_gestures_suspended(true);
    }
    std::thread::spawn(move || {
        if let Err(error) = prepare(&app, id, mode) {
            abort(&app, id);
            report(&app, mode, error);
        }
    });
}

fn report(app: &AppHandle, mode: Mode, error: anyhow::Error) {
    let key = if mode == Mode::Screenshot { "b.cap.shotFailed" } else { "b.cap.recFailed" };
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

fn prepare(app: &AppHandle, id: u32, mode: Mode) -> Result<()> {
    #[cfg(target_os = "macos")]
    if mode == Mode::Screenshot && !gesture_platform::permissions::screen_capture_allowed() {
        let _ = gesture_platform::permissions::request_screen_capture();
        ensure!(
            gesture_platform::permissions::screen_capture_allowed(),
            i18n::t("b.cap.needPerm")
        );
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
        std::thread::sleep(Duration::from_millis(80));
    }
    let windows = capture::windows();
    let displays = std::thread::scope(|scope| {
        monitors
            .into_iter()
            .map(|monitor| {
                scope.spawn(move || -> Result<Display> {
                    let frame = (mode == Mode::Screenshot)
                        .then(|| capture::capture(monitor))
                        .transpose()?;
                    Ok(Display {
                        monitor,
                        frame,
                        ready: false,
                    })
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
    let monitors: Vec<_> = displays.iter().map(|display| display.monitor).collect();
    {
        let state = app.state::<Capture>();
        let mut current = state.0.lock().unwrap();
        let active = current
            .as_mut()
            .filter(|active| active.id == id)
            .context(i18n::t("b.cap.selClosed"))?;
        active.displays = displays;
        active.windows = windows;
    }
    let handle = app.clone();
    native_window::on_main(app, move || {
        for monitor in monitors {
            let builder = WebviewWindowBuilder::new(
                &handle,
                label(id, monitor.id),
                WebviewUrl::App("capture.html".into()),
            )
            .title(i18n::t("b.cap.selTitle"))
            .visible(false)
            .focused(false)
            .transparent(true)
            .decorations(false)
            .shadow(false)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false);
            let window = builder.build()?;
            native_window::configure(&window, Level::Capture)?;
            native_window::set_frame(&window, monitor.bounds)?;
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
                    let current = state.0.lock().unwrap();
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
                let error = if !ready && started.elapsed() >= Duration::from_secs(10) {
                    Some(anyhow::anyhow!(i18n::t("b.cap.selTimeout")))
                } else if capture::monitors().ok().as_ref() != Some(&expected) {
                    Some(anyhow::anyhow!(i18n::t("b.cap.layoutChanged")))
                } else {
                    None
                };
                if let Some(error) = error {
                    abort(&owner, id);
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

fn finish(app: &AppHandle, id: u32) -> Option<Mode> {
    let active = {
        let state = app.state::<Capture>();
        let mut current = state.0.lock().unwrap();
        if current.as_ref()?.id != id {
            return None;
        }
        let active = current.take()?;
        input_guard::set_gestures_suspended(false);
        active
    };
    for display in active.displays {
        if let Some(window) = app.get_webview_window(&label(id, display.monitor.id)) {
            let _ = window.hide();
            let _ = window.destroy();
        }
    }
    Some(active.mode)
}

fn abort(app: &AppHandle, id: u32) {
    if finish(app, id) == Some(Mode::Record) {
        crate::recorder::cancel_selection();
    }
}

pub fn on_destroyed(app: &AppHandle, label: &str) {
    if let Some((id, _)) = ids(label) {
        abort(app, id);
    }
}

fn ids(label: &str) -> Option<(u32, u32)> {
    let (id, display) = label.strip_prefix("capture-")?.split_once('-')?;
    Some((id.parse().ok()?, display.parse().ok()?))
}

fn caller(window: &WebviewWindow) -> Result<(u32, u32)> {
    ids(window.label()).context("无效的框选窗口")
}

pub fn request_pin(app: &AppHandle) -> Result<bool> {
    let target = {
        let state = app.state::<Capture>();
        let mut current = state.0.lock().unwrap();
        let Some(active) = current
            .as_mut()
            .filter(|active| active.mode == Mode::Screenshot)
        else {
            return Ok(false);
        };
        if active.editing.is_none() {
            active.pin_requested = true;
        }
        active.editing.map(|display| label(active.id, display))
    };
    if let Some(target) = target {
        app.emit_to(target, "capture:pin", ())?;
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
        let current = state.0.lock().unwrap();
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

pub fn protocol_frame(
    app: &AppHandle,
    label: &str,
    path: &str,
) -> Option<tauri::http::Response<Vec<u8>>> {
    let (id, display) = ids(label)?;
    if path != format!("/frame/{id}/{display}") {
        return None;
    }
    let state = app.state::<Capture>();
    let current = state.0.lock().unwrap();
    let frame = current
        .as_ref()
        .filter(|active| active.id == id)?
        .displays
        .iter()
        .find(|d| d.monitor.id == display)?
        .frame
        .as_ref()?;
    Some(crate::image_io::frame_response(frame))
}

#[tauri::command]
pub async fn capture_ready(window: WebviewWindow) -> Result<(), String> {
    let (id, index) = caller(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        let monitors = {
            let state = owner.state::<Capture>();
            let mut current = state.0.lock().unwrap();
            let active = current
                .as_mut()
                .filter(|active| active.id == id)
                .context(i18n::t("b.cap.selClosed"))?;
            let display = active
                .displays
                .iter_mut()
                .find(|d| d.monitor.id == index)
                .context(i18n::t("b.cap.monitorGone"))?;
            display.ready = true;
            if active.started || active.displays.iter().any(|d| !d.ready) {
                return Ok(());
            }
            active.started = true;
            active
                .displays
                .iter()
                .map(|d| d.monitor)
                .collect::<Vec<_>>()
        };
        if capture::monitors()? != monitors {
            abort(&owner, id);
            anyhow::bail!(i18n::t("b.cap.layoutChanged"));
        }
        let focused = native_window::near_monitor(&monitors, input::cursor_pos());
        for monitor in monitors {
            let window = owner
                .get_webview_window(&label(id, monitor.id))
                .context(i18n::t("b.cap.selWinClosed"))?;
            window.show()?;
            native_window::configure(&window, Level::Capture)?;
            if focused == Some(monitor) {
                native_window::foreground(&window)?;
            }
        }
        Ok(())
    })
    .map_err(|e| {
        abort(&app, id);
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
        let current = state.0.lock().unwrap();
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
    abort(window.app_handle(), id);
    Ok(())
}

fn active_area(window: &WebviewWindow, rect: Rect, mode: Mode) -> Result<(u32, Area)> {
    let (id, index) = caller(window)?;
    let state = window.state::<Capture>();
    let current = state.0.lock().unwrap();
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

#[tauri::command]
pub fn capture_stage(
    window: WebviewWindow,
    rect: crate::image_io::WireRect,
) -> Result<bool, String> {
    (|| -> Result<_> {
        let (id, area) = active_area(&window, rect.into(), Mode::Screenshot)?;
        let state = window.state::<Capture>();
        let mut current = state.0.lock().unwrap();
        let active = current
            .as_mut()
            .filter(|s| s.id == id && s.editing.is_none())
            .context(i18n::t("b.cap.editStarted"))?;
        active.editing = Some(area.monitor.id);
        for display in &active.displays {
            if display.monitor.id != area.monitor.id {
                let _ = window.app_handle().emit_to(
                    tauri::EventTarget::webview_window(label(id, display.monitor.id)),
                    "capture:background",
                    (),
                );
            }
        }
        Ok(std::mem::take(&mut active.pin_requested))
    })()
    .map_err(|e| e.to_string())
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
        ensure!(finish(&owner, id) == Some(Mode::Record), i18n::t("b.cap.recSelClosed"));
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    if let Err(e) = crate::recorder::spawn(app.clone(), area) {
        crate::recorder::cancel_selection();
        report(&app, Mode::Record, e);
    }
    Ok(())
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
        let current = state.0.lock().unwrap();
        if !current
            .as_ref()
            .is_some_and(|s| s.id == current_id && s.editing == Some(display))
        {
            return Err(i18n::t("b.cap.editClosed").into());
        }
    }
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        match upload.meta.action.as_str() {
            "pin" => {
                crate::pin::from_capture(&app, area, upload)?;
            }
            "copy" => crate::image_io::copy(&window, &upload)?,
            "save" => {
                if !crate::image_io::save(&window, &upload)? {
                    return Ok(());
                }
            }
            _ => anyhow::bail!("未知截图操作"),
        }
        let owner = app.clone();
        native_window::on_main(&app, move || {
            finish(&owner, id);
            Ok(())
        })?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn capture_focus(window: WebviewWindow) -> Result<(), String> {
    let (id, _) = caller(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        let editing = {
            let state = owner.state::<Capture>();
            let current = state.0.lock().unwrap();
            current
                .as_ref()
                .filter(|active| active.id == id)
                .and_then(|active| active.editing)
        };
        if let Some(editing) = editing
            && let Some(window) = owner.get_webview_window(&label(id, editing))
        {
            native_window::foreground(&window)?;
        }
        Ok(())
    })
    .map_err(|e| e.to_string())
}
