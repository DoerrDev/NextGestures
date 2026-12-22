#[cfg(windows)]
mod audio;
#[cfg(target_os = "macos")]
#[path = "recorder/mac.rs"]
mod backend;
#[cfg(windows)]
#[path = "recorder/win.rs"]
mod backend;
mod common;
#[cfg(windows)]
mod dxgi;
mod keys;
#[cfg(all(target_os = "macos", debug_assertions))]
#[path = "recorder/smoke.rs"]
pub(crate) mod smoke;

use anyhow::{Context, Result, ensure};
use gesture_platform::{capture::Rect, input_guard};
use serde::Serialize;
use std::sync::mpsc::{self, Sender};
use std::sync::{
    Mutex,
    atomic::{AtomicU32, Ordering},
};
use std::time::Duration;
use tauri::{
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use tauri_plugin_dialog::{DialogExt, MessageDialogKind};

use crate::capture::Area;
use crate::feedback::grab;
use crate::i18n;
use crate::native_window::{self, Level};
use common::{
    CaptureSpec, Command, DEFAULT_FPS, FRAME_RATES, Quality, Resolution, save_recording,
    toolbar_position,
};

const TOOLBAR: &str = "rec-toolbar";
const BORDER: &str = "rec-border";
const KEYS: &str = "rec-keys";

fn label(role: &str, id: u32) -> String {
    format!("{role}-{id}")
}
const READY_TIMEOUT: Duration = Duration::from_secs(8);
const STATE_EVENT: &str = "rec:state";
const KEYS_EVENT: &str = "rec:keys";
const BORDER_READY: u8 = 1;
const TOOLBAR_READY: u8 = 2;
const ALL_READY: u8 = BORDER_READY | TOOLBAR_READY;

static SESSION: Mutex<Session> = Mutex::new(Session::None);
static NEXT_ID: AtomicU32 = AtomicU32::new(1);

enum Session {
    None,
    Selecting,
    Controls(Controls),
}

struct Controls {
    id: u32,
    area: Area,
    state: State,
    ready: u8,
    command: Option<Sender<Command>>,
    cancelled: bool,
    keys: Option<keys::KeyListener>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Idle,
    Recording,
    Saving,
}

/// 当前系统支持哪些录制选项，不支持的开关在工具栏里置灰。
#[derive(Clone, Copy, Serialize)]
struct Caps {
    audio: bool,
    keys: bool,
    cursor: bool,
}

const CAPS: Caps = Caps {
    audio: cfg!(windows),
    keys: cfg!(windows),
    cursor: true,
};

#[derive(Clone, Copy, Serialize)]
pub struct State {
    phase: Phase,
    fps: u32,
    gif: bool,
    quality: Quality,
    audio: bool,
    keys: bool,
    cursor: bool,
    caps: Caps,
}

pub fn begin_selection(_app: &AppHandle) -> Result<()> {
    let mut session = SESSION.lock().unwrap();
    ensure!(matches!(*session, Session::None), i18n::t("b.rec.already"));
    #[cfg(target_os = "macos")]
    {
        use gesture_platform::permissions;
        ensure!(backend::available(), i18n::t("b.rec.needMac"));
        ensure!(
            permissions::screen_capture_allowed() || permissions::request_screen_capture(),
            i18n::t("b.rec.needPerm")
        );
    }
    *session = Session::Selecting;
    Ok(())
}

pub fn cancel_selection() {
    let mut session = SESSION.lock().unwrap();
    if matches!(*session, Session::Selecting) {
        *session = Session::None;
    }
}

pub fn spawn(app: AppHandle, area: Area) -> Result<()> {
    let id = NEXT_ID.fetch_add(1, Ordering::Relaxed);
    {
        let mut session = SESSION.lock().unwrap();
        ensure!(
            matches!(*session, Session::Selecting),
            i18n::t("b.rec.noSelection")
        );
        *session = Session::Controls(Controls {
            id,
            area,
            state: State {
                phase: Phase::Idle,
                fps: DEFAULT_FPS,
                gif: false,
                quality: Quality::Ultra,
                audio: false,
                keys: false,
                cursor: false,
                caps: CAPS,
            },
            ready: 0,
            command: None,
            cancelled: false,
            keys: None,
        });
    }
    let ui = app.clone();
    if let Err(error) = app.run_on_main_thread(move || {
        if let Err(error) = make_windows(&ui, id) {
            close(&ui, id);
            report(&ui, error);
        }
    }) {
        clear(id);
        return Err(error.into());
    }
    Ok(())
}

fn make_windows(app: &AppHandle, id: u32) -> Result<()> {
    let geometry = with_controls(id, |controls| {
        let area = &controls.area;
        let scale = area.monitor.css_scale;
        let width = (656.0 * scale).round() as i32;
        let height = (48.0 * scale).round() as i32;
        let gap = (8.0 * scale).round() as i32;
        let (x, y) = toolbar_position(area.rect, area.monitor.work, width, height, gap);
        Ok((
            Rect {
                x,
                y,
                w: width as u32,
                h: height as u32,
            },
            border_rect(area),
            scale,
        ))
    })?;
    let (toolbar_rect, border_rect, scale) = geometry;
    let border = make_window(app, id, BORDER, border_rect, scale)?;
    border.set_ignore_cursor_events(true)?;
    native_window::configure(&border, Level::NonActivating)?;
    let toolbar = make_window(app, id, TOOLBAR, toolbar_rect, scale)?;
    native_window::configure(&toolbar, Level::Floating)?;
    let ui = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(READY_TIMEOUT);
        let app = ui.clone();
        let _ = ui.run_on_main_thread(move || {
            let pending =
                with_controls(id, |controls| Ok(controls.ready != ALL_READY)).unwrap_or(false);
            if pending {
                close(&app, id);
                report(&app, anyhow::anyhow!(i18n::t("b.rec.toolbarTimeout")));
            }
        });
    });
    Ok(())
}

fn border_rect(area: &Area) -> Rect {
    let screen = area.monitor.bounds;
    let region = area.rect;
    let thickness = (3.0 * area.monitor.css_scale).round() as i32;
    let right = region.x + region.w as i32;
    let bottom = region.y + region.h as i32;
    let x = if region.x - thickness < screen.x {
        region.x
    } else {
        region.x - thickness
    };
    let y = if region.y - thickness < screen.y {
        region.y
    } else {
        region.y - thickness
    };
    let right = if right + thickness > screen.x + screen.w as i32 {
        right
    } else {
        right + thickness
    };
    let bottom = if bottom + thickness > screen.y + screen.h as i32 {
        bottom
    } else {
        bottom + thickness
    };
    Rect {
        x,
        y,
        w: (right - x) as u32,
        h: (bottom - y) as u32,
    }
}

fn make_window(
    app: &AppHandle,
    id: u32,
    label: &str,
    rect: Rect,
    scale: f64,
) -> Result<WebviewWindow> {
    let border = label == BORDER;
    let keys = label == KEYS;
    let role = if border {
        "border"
    } else if keys {
        "keys"
    } else {
        "toolbar"
    };
    let path = format!("recorder.html?role={role}&id={id}");
    let builder =
        WebviewWindowBuilder::new(app, self::label(label, id), WebviewUrl::App(path.into()))
            .title(i18n::t("b.rec.title"))
            .inner_size(f64::from(rect.w) / scale, f64::from(rect.h) / scale)
            .decorations(false)
            .transparent(true)
            .visible(false)
            .focused(false)
            .focusable(!border && !keys)
            .resizable(false)
            .skip_taskbar(true)
            .always_on_top(true)
            .shadow(false)
            // 按键覆盖窗口要被录进画面，其余控件不录
            .content_protected(!keys);

    let window = builder.build()?;
    native_window::set_frame(&window, rect)?;
    if keys {
        return Ok(window);
    }
    let ui = app.clone();
    window.on_window_event(move |event| {
        if matches!(event, WindowEvent::Destroyed) {
            let app = ui.clone();
            let _ = ui.run_on_main_thread(move || {
                if with_controls(id, |controls| Ok(controls.state.phase != Phase::Saving))
                    .unwrap_or(false)
                {
                    let _ = cancel(&app, id);
                }
            });
        }
    });
    Ok(window)
}

fn with_controls<T>(id: u32, f: impl FnOnce(&mut Controls) -> Result<T>) -> Result<T> {
    match &mut *SESSION.lock().unwrap() {
        Session::Controls(controls) if controls.id == id => f(controls),
        _ => anyhow::bail!(i18n::t("b.rec.ended")),
    }
}

fn clear(id: u32) {
    let mut session = SESSION.lock().unwrap();
    if matches!(&*session, Session::Controls(controls) if controls.id == id) {
        *session = Session::None;
    }
}

fn close(app: &AppHandle, id: u32) {
    if with_controls(id, |_| Ok(())).is_err() {
        return;
    }
    let _ = take_keys(id);
    for label in [BORDER, TOOLBAR, KEYS] {
        if let Some(window) = app.get_webview_window(&self::label(label, id)) {
            let _ = window.destroy();
        }
    }
    input_guard::set_recording_input_rect(None);
    clear(id);
    grab::ended(app, grab::Kind::Video);
}

/// 取走并丢弃按键监听器（丢弃即停止监听）。
fn take_keys(id: u32) -> Option<keys::KeyListener> {
    with_controls(id, |controls| Ok(controls.keys.take()))
        .ok()
        .flatten()
}

fn keys_rect(area: &Area) -> Rect {
    let scale = area.monitor.css_scale;
    let margin = (16.0 * scale).round() as i32;
    let width = ((560.0 * scale).round() as i32)
        .min(area.rect.w as i32 - margin)
        .max(1);
    let height = ((72.0 * scale).round() as i32)
        .min(area.rect.h as i32)
        .max(1);
    // 右上角
    Rect {
        x: (area.rect.x + area.rect.w as i32 - width - margin / 2).max(area.rect.x),
        y: area.rect.y + margin / 2,
        w: width as u32,
        h: height as u32,
    }
}

/// 开始监听按键并建立按键覆盖窗口（窗口自己加载完再通过 rec_keys_ready 显示）。
fn start_keys(app: &AppHandle, id: u32) -> Result<()> {
    let (rect, scale) = with_controls(id, |controls| {
        Ok((keys_rect(&controls.area), controls.area.monitor.css_scale))
    })?;
    let target = label(KEYS, id);
    let emitter = app.clone();
    let mut first = true;
    let listener = keys::KeyListener::start(move |pressed| {
        if std::mem::take(&mut first) {
            log::info!("按键显示：收到第一个按键 {pressed:?}");
        }
        if let Err(error) = emitter.emit_to(target.as_str(), KEYS_EVENT, pressed) {
            log::warn!("按键显示：发送按键失败：{error}");
        }
    })?;
    log::info!("按键显示：监听已启动");
    with_controls(id, |controls| {
        controls.keys = Some(listener);
        Ok(())
    })?;
    // rec_start 是同步命令，正跑在主线程上；在这里直接建窗口会在 Windows 上死锁。
    // 主线程上调 run_on_main_thread 会立刻同步执行，所以要换一个线程去投递，
    // 让建窗口排到命令返回之后。
    let ui = app.clone();
    std::thread::spawn(move || {
        let app = ui.clone();
        let _ = ui.run_on_main_thread(move || {
            if with_controls(id, |controls| Ok(controls.keys.is_some())).unwrap_or(false) {
                match make_window(&app, id, KEYS, rect, scale) {
                    Ok(_) => log::info!(
                        "按键显示：窗口已创建 ({}, {}) {}×{}",
                        rect.x,
                        rect.y,
                        rect.w,
                        rect.h
                    ),
                    Err(error) => log::warn!("按键显示窗口创建失败：{error:#}"),
                }
            }
        });
    });
    Ok(())
}

fn stop_keys(app: &AppHandle, id: u32) {
    drop(take_keys(id));
    if let Some(window) = app.get_webview_window(&label(KEYS, id)) {
        let _ = window.destroy();
    }
}

#[tauri::command]
pub fn rec_keys_ready(app: AppHandle, window: WebviewWindow, id: u32) -> Result<(), String> {
    (|| {
        ensure!(window.label() == label(KEYS, id), "无效的按键显示窗口");
        // 启动失败或录制已结束时，窗口可能已经没了；此时无事可做
        with_controls(id, |_| Ok(()))?;
        native_window::configure(&window, Level::NonActivating)?;
        window.set_ignore_cursor_events(true)?;
        window.show()?;
        let _ = app;
        log::info!("按键显示：窗口已显示");
        Ok(())
    })()
    .map_err(|error| {
        log::warn!("按键显示窗口初始化失败：{error:#}");
        format_error(error)
    })
}

fn hide(app: &AppHandle, role: &str, id: u32) {
    if role == TOOLBAR {
        input_guard::set_recording_input_rect(None);
    }
    if let Some(window) = app.get_webview_window(&label(role, id)) {
        let _ = window.hide();
    }
}

fn publish(app: &AppHandle, id: u32, state: State) {
    for label in [BORDER, TOOLBAR] {
        let _ = app.emit_to(self::label(label, id), STATE_EVENT, state);
    }
}

fn report(app: &AppHandle, error: anyhow::Error) {
    log::warn!("录屏失败：{error:#}");
    crate::engine::toast(
        app,
        &i18n::t_with("b.cap.recFailed", &[("error", &format!("{error:#}"))]),
    );
}

fn checked_toolbar(window: &WebviewWindow, id: u32) -> Result<()> {
    ensure!(window.label() == label(TOOLBAR, id), "无效的录屏工具栏");
    Ok(())
}

fn readiness(app: &AppHandle, id: u32, label: &str) -> Result<State> {
    let flag = if label == self::label(BORDER, id) {
        BORDER_READY
    } else if label == self::label(TOOLBAR, id) {
        TOOLBAR_READY
    } else {
        anyhow::bail!("无效的录屏窗口");
    };
    let (show, state) = with_controls(id, |controls| {
        let before = controls.ready;
        controls.ready |= flag;
        Ok((
            before != ALL_READY && controls.ready == ALL_READY,
            controls.state,
        ))
    })?;
    if show {
        let result = (|| -> Result<()> {
            let border = app
                .get_webview_window(&self::label(BORDER, id))
                .context("缺少录屏边框")?;
            let toolbar = app
                .get_webview_window(&self::label(TOOLBAR, id))
                .context("缺少录屏工具栏")?;
            border.show()?;
            toolbar.show()?;
            input_guard::set_recording_input_rect(Some(native_window::frame(&toolbar)?));
            native_window::foreground(&toolbar)?;
            Ok(())
        })();
        if let Err(error) = result {
            let details = format!("{error:#}");
            close(app, id);
            report(app, error);
            anyhow::bail!(details);
        }
    }
    Ok(state)
}

#[tauri::command]
pub fn rec_ready(app: AppHandle, window: WebviewWindow, id: u32) -> Result<State, String> {
    readiness(&app, id, window.label()).map_err(format_error)
}

fn start(app: &AppHandle, id: u32) -> Result<()> {
    #[cfg(target_os = "macos")]
    let exclude = [
        backend::window_number(
            &app.get_webview_window(&self::label(BORDER, id))
                .context("缺少录屏边框")?,
        )?,
        backend::window_number(
            &app.get_webview_window(&self::label(TOOLBAR, id))
                .context("缺少录屏工具栏")?,
        )?,
    ];
    #[cfg(windows)]
    let exclude = [0; 2];

    let (sender, receiver) = mpsc::channel();
    let (spec, state) = with_controls(id, |controls| {
        ensure!(
            controls.state.phase == Phase::Idle && controls.ready == ALL_READY,
            i18n::t("b.rec.started")
        );
        let mut spec = CaptureSpec::new(
            &controls.area,
            Resolution::Original,
            controls.state.quality,
            controls.state.fps,
            exclude,
        )?;
        spec.cursor = controls.state.cursor;
        #[cfg(windows)]
        {
            spec.audio = controls.state.audio;
        }
        controls.command = Some(sender);
        controls.state.phase = Phase::Recording;
        Ok((spec, controls.state))
    })?;
    if state.keys {
        if let Err(error) = start_keys(app, id).context(i18n::t("b.rec.keysFailed")) {
            stop_keys(app, id);
            with_controls(id, |controls| {
                controls.command = None;
                controls.state.phase = Phase::Idle;
                Ok(())
            })?;
            return Err(error);
        }
    }
    let ui = app.clone();
    if let Err(error) = std::thread::Builder::new()
        .name("region-recorder".into())
        .spawn(move || {
            let result = std::panic::catch_unwind(|| -> Result<tempfile::TempDir> {
                let directory = tempfile::Builder::new()
                    .prefix("nextgestures-recording-")
                    .tempdir()?;
                let path = directory.path().join(if state.gif {
                    "recording.gif"
                } else {
                    "recording.mp4"
                });
                if state.gif {
                    backend::record_gif(spec, receiver, &path, state.quality)?;
                } else {
                    backend::record(spec, receiver, &path)?;
                }
                Ok(directory)
            })
            .unwrap_or_else(|_| Err(anyhow::anyhow!(i18n::t("b.rec.threadDied"))));
            let app = ui.clone();
            let _ = ui.run_on_main_thread(move || finish(&app, id, result));
        })
    {
        stop_keys(app, id);
        with_controls(id, |controls| {
            controls.command = None;
            controls.state.phase = Phase::Idle;
            Ok(())
        })?;
        return Err(error.into());
    }
    publish(app, id, state);
    Ok(())
}

fn stop(app: &AppHandle, id: u32) -> Result<()> {
    let state = with_controls(id, |controls| {
        ensure!(
            controls.state.phase == Phase::Recording,
            i18n::t("b.rec.notRecording")
        );
        let sender = controls
            .command
            .take()
            .context(i18n::t("b.rec.threadDied"))?;
        sender
            .send(Command::Stop)
            .context(i18n::t("b.rec.threadDied"))?;
        controls.state.phase = Phase::Saving;
        Ok(controls.state)
    })?;
    hide(app, BORDER, id);
    stop_keys(app, id);
    publish(app, id, state);
    Ok(())
}

fn cancel(app: &AppHandle, id: u32) -> Result<()> {
    let keep_session = with_controls(id, |controls| match controls.state.phase {
        Phase::Idle => Ok(false),
        Phase::Recording => {
            controls.cancelled = true;
            if let Some(sender) = controls.command.take() {
                let _ = sender.send(Command::Cancel);
            }
            Ok(true)
        }
        Phase::Saving => anyhow::bail!(i18n::t("b.rec.saving")),
    })?;
    if keep_session {
        hide(app, BORDER, id);
        hide(app, TOOLBAR, id);
        stop_keys(app, id);
    } else {
        close(app, id);
    }
    Ok(())
}

#[tauri::command]
pub fn rec_start(app: AppHandle, window: WebviewWindow, id: u32) -> Result<(), String> {
    checked_toolbar(&window, id)
        .and_then(|_| {
            start(&app, id).map_err(|error| {
                let details = format_error(error);
                crate::engine::toast(&app, &details);
                anyhow::anyhow!(details)
            })
        })
        .map_err(format_error)
}

#[tauri::command]
pub fn rec_stop(app: AppHandle, window: WebviewWindow, id: u32) -> Result<(), String> {
    checked_toolbar(&window, id)
        .and_then(|_| stop(&app, id))
        .map_err(format_error)
}

#[tauri::command]
pub fn rec_cancel(app: AppHandle, window: WebviewWindow, id: u32) -> Result<(), String> {
    checked_toolbar(&window, id)
        .and_then(|_| cancel(&app, id))
        .map_err(format_error)
}

#[tauri::command]
pub fn rec_set_options(
    app: AppHandle,
    window: WebviewWindow,
    id: u32,
    fps: Option<u32>,
    gif: Option<bool>,
    quality: Option<Quality>,
    audio: Option<bool>,
    keys: Option<bool>,
    cursor: Option<bool>,
) -> Result<State, String> {
    checked_toolbar(&window, id)
        .and_then(|_| {
            let state = with_controls(id, |controls| {
                ensure!(
                    controls.state.phase == Phase::Idle,
                    i18n::t("b.rec.running")
                );
                let mut next = controls.state;
                next.gif = gif.unwrap_or(next.gif);
                next.fps = fps.unwrap_or(next.fps);
                next.quality = quality.unwrap_or(next.quality);
                let rates: &[u32] = if next.gif {
                    &[10, 15, 20, 30]
                } else {
                    &FRAME_RATES
                };
                ensure!(rates.contains(&next.fps), i18n::t("b.rec.badFps"));
                if next.gif {
                    ensure!(
                        next.quality != Quality::NearLossless,
                        i18n::t("b.rec.optionUnsupported")
                    );
                    next.audio = false;
                }
                for (value, supported, slot) in [
                    (audio, next.caps.audio && !next.gif, &mut next.audio),
                    (keys, next.caps.keys, &mut next.keys),
                    (cursor, next.caps.cursor, &mut next.cursor),
                ] {
                    if let Some(value) = value {
                        ensure!(supported || !value, i18n::t("b.rec.optionUnsupported"));
                        *slot = value;
                    }
                }
                controls.state = next;
                Ok(next)
            })?;
            publish(&app, id, state);
            Ok(state)
        })
        .map_err(format_error)
}

fn finish(app: &AppHandle, id: u32, result: Result<tempfile::TempDir>) {
    let Ok((cancelled, gif)) =
        with_controls(id, |controls| Ok((controls.cancelled, controls.state.gif)))
    else {
        return;
    };
    if cancelled {
        close(app, id);
        crate::engine::toast(app, i18n::t("b.rec.cancelled"));
        return;
    }
    let video = match result {
        Ok(video) => video,
        Err(error) => {
            close(app, id);
            report(app, error);
            return;
        }
    };
    hide(app, BORDER, id);
    hide(app, TOOLBAR, id);
    let name = chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string();
    let ui = app.clone();
    if grab::waiting(app, grab::Kind::Video) {
        let ext = if gif { "gif" } else { "mp4" };
        // 太大时留给下面的保存框，录好的内容不会丢
        if std::fs::read(video.path().join(format!("recording.{ext}")))
            .is_ok_and(|data| grab::deliver(app, grab::Kind::Video, ext, data))
        {
            close(app, id);
            return;
        }
    }
    let (ext, filter) = if gif {
        ("gif", "b.rec.gifFilter")
    } else {
        ("mp4", "b.rec.mp4Filter")
    };
    app.dialog()
        .file()
        .add_filter(i18n::t(filter), &[ext])
        .set_file_name(format!("{name}.{ext}"))
        .save_file(move |destination| {
            if let Some(destination) = destination {
                export(
                    &ui,
                    id,
                    video,
                    ext,
                    destination.into_path().map_err(anyhow::Error::from),
                );
            } else {
                close(&ui, id);
            }
        });
}

fn export(
    app: &AppHandle,
    id: u32,
    video: tempfile::TempDir,
    ext: &'static str,
    destination: Result<std::path::PathBuf>,
) {
    let source = video.path().join(format!("recording.{ext}"));
    let path = match destination.and_then(|path| {
        ensure!(
            path.extension()
                .is_some_and(|suffix| suffix.eq_ignore_ascii_case(ext)),
            i18n::t("b.rec.badExt")
        );
        Ok(path)
    }) {
        Ok(path) => path,
        Err(error) => {
            close(app, id);
            export_failed(app, video, &source, error);
            return;
        }
    };
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let result = std::panic::catch_unwind(|| save_recording(&source, &path))
            .unwrap_or_else(|_| Err(anyhow::anyhow!(i18n::t("b.rec.exportThreadDied"))));
        let ui = app.clone();
        let _ = app.run_on_main_thread(move || {
            close(&ui, id);
            match result {
                Ok(()) => crate::engine::toast(
                    &ui,
                    &i18n::t_with("b.rec.savedTo", &[("path", &path.display().to_string())]),
                ),
                Err(error) => export_failed(&ui, video, &source, error),
            }
        });
    });
}

fn export_failed(
    app: &AppHandle,
    video: tempfile::TempDir,
    source: &std::path::Path,
    error: anyhow::Error,
) {
    let _ = video.keep();
    let details = i18n::t_with(
        "b.rec.sourceKept",
        &[
            ("error", &format!("{error:#}")),
            ("path", &source.display().to_string()),
        ],
    );
    app.dialog()
        .message(details)
        .title(i18n::t("b.rec.saveFailedTitle"))
        .kind(MessageDialogKind::Error)
        .show(|_| {});
}

fn format_error(error: anyhow::Error) -> String {
    format!("{error:#}")
}
