use std::collections::BTreeMap;
use std::io::Write;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, mpsc};

use anyhow::{Context, Result, ensure};
use gesture_platform::capture::{self, Frame, Monitor, Rect, validate_image};
use gesture_platform::{PinContent, clipboard, input, input_guard};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{
    capture::Area,
    i18n,
    image_io::{self, Upload},
    native_window::{self, Level},
};

const LIMIT: usize = 20;
const TOOLBAR: &str = "pin-toolbar";
fn title() -> &'static str {
    i18n::t("b.pin.title")
}
static NEXT: AtomicU32 = AtomicU32::new(1);

enum Picture {
    Image(Frame),
    Text { text: String, rtf: Option<Vec<u8>> },
}

struct Pin {
    picture: Picture,
    view: View,
    rect: Rect,
    monitor: Monitor,
    ready: bool,
    closing: bool,
    toolbar: Option<serde_json::Value>,
}

#[derive(Clone, Serialize, Deserialize)]
pub struct View {
    zoom: f64,
    alpha: u8,
    folded: bool,
    #[serde(default)]
    shapes: Vec<serde_json::Value>,
}

struct Closed {
    original: tempfile::NamedTempFile,
    w: u32,
    h: u32,
    view: View,
    rect: Rect,
    monitor: Monitor,
}

enum History {
    Pending(mpsc::Receiver<Result<Closed>>),
    Ready(Closed),
}

#[derive(Default)]
struct Pins {
    open: BTreeMap<u32, Pin>,
    history: BTreeMap<u64, History>,
    history_dir: Option<tempfile::TempDir>,
    close_order: u64,
    focused: Option<u32>,
    last_sequence: Option<u32>,
    toolbar_ready: bool,
    toolbar_rect: Option<Rect>,
}

#[derive(Default)]
pub struct State(Mutex<Pins>);

fn label(id: u32) -> String {
    format!("pin-{id}")
}

fn id(window: &WebviewWindow) -> Result<u32> {
    window
        .label()
        .strip_prefix("pin-")
        .and_then(|id| id.parse().ok())
        .context("无效的贴图窗口")
}

fn change<T>(app: &AppHandle, operation: impl FnOnce(&mut Pins) -> Result<T>) -> Result<T> {
    operation(&mut app.state::<State>().0.lock().unwrap())
}

pub fn spawn_paste(app: AppHandle) {
    std::thread::spawn(move || {
        let result = crate::capture::request_pin(&app)
            .and_then(|claimed| if claimed { Ok(()) } else { paste(&app) });
        if let Err(error) = result {
            log::warn!("贴图失败：{error:#}");
            crate::engine::toast(&app, &error.to_string());
        }
    });
}

pub fn from_capture(app: &AppHandle, area: Area, upload: Upload) -> Result<()> {
    upload.rgba()?;
    let Upload { meta, bytes } = upload;
    let view = View {
        zoom: 1.0,
        alpha: 255,
        folded: false,
        shapes: meta.shapes,
    };
    let picture = Picture::Image(Frame {
        rgba: bytes,
        w: meta.w,
        h: meta.h,
    });
    let owner = app.clone();
    native_window::on_main(app, move || {
        open(&owner, picture, view, area.rect, area.monitor)
    })
}

fn paste(app: &AppHandle) -> Result<()> {
    let sequence = clipboard::sequence_number();
    let changed = change(app, |pins| {
        Ok(pins.last_sequence.replace(sequence) != Some(sequence))
    })?;
    if changed {
        match clipboard::pin_content() {
            Ok(Some(content)) => return from_clipboard(app, content),
            Ok(None) => {}
            Err(error) => log::warn!("读取剪贴板贴图失败：{error:#}"),
        }
    }
    let closed = change(app, |pins| {
        ensure!(
            pins.history.is_empty() || pins.open.len() < LIMIT,
            i18n::t("b.pin.limit")
        );
        Ok(pins.history.pop_last())
    })?;
    if let Some((order, entry)) = closed {
        let closed = match entry {
            History::Ready(closed) => closed,
            History::Pending(waiting) => waiting.recv()??,
        };
        let result = restore(app, &closed);
        if result.is_err() {
            change(app, |pins| {
                add_history(pins, order, History::Ready(closed));
                Ok(())
            })?;
        }
        return result;
    }
    let ids = change(app, |pins| {
        Ok(pins.open.keys().copied().collect::<Vec<_>>())
    })?;
    ensure!(!ids.is_empty(), i18n::t("b.pin.nothing"));
    for id in ids {
        let _ = app.emit_to(label(id), "pin:flash", ());
    }
    Ok(())
}

fn from_clipboard(app: &AppHandle, content: PinContent) -> Result<()> {
    let picture = match content {
        PinContent::Image {
            width,
            height,
            pixels,
        } => {
            let frame = Frame {
                w: width as u32,
                h: height as u32,
                rgba: pixels,
            };
            ensure!(
                frame.rgba.len() == validate_image(frame.w, frame.h)?,
                i18n::t("b.pin.badPixels")
            );
            Picture::Image(frame)
        }
        PinContent::Text { text, rtf } => Picture::Text { text, rtf },
    };
    let owner = app.clone();
    native_window::on_main(app, move || {
        let cursor = input::cursor_pos();
        let monitor = native_window::near_monitor(&capture::monitors()?, cursor)
            .context(i18n::t("b.pin.noMonitor"))?;
        let rect = match &picture {
            Picture::Image(frame) => near_cursor(monitor, frame.w, frame.h, cursor),
            Picture::Text { .. } => Rect {
                x: cursor.0,
                y: cursor.1,
                w: 1,
                h: 1,
            },
        };
        let view = View {
            zoom: 1.0,
            alpha: 255,
            folded: false,
            shapes: Vec::new(),
        };
        open(&owner, picture, view, rect, monitor)
    })
}

fn near_cursor(monitor: Monitor, w: u32, h: u32, cursor: (i32, i32)) -> Rect {
    let w = (f64::from(w) / monitor.pixel_per_unit).round().max(1.0) as u32;
    let h = (f64::from(h) / monitor.pixel_per_unit).round().max(1.0) as u32;
    let work = monitor.work;
    Rect {
        x: (cursor.0 - w as i32 / 2).clamp(work.x, (work.right() - w as i32).max(work.x)),
        y: (cursor.1 - h as i32 / 2).clamp(work.y, (work.bottom() - h as i32).max(work.y)),
        w,
        h,
    }
}

fn restore(app: &AppHandle, closed: &Closed) -> Result<()> {
    let rgba = std::fs::read(closed.original.path())?;
    ensure!(
        rgba.len() == validate_image(closed.w, closed.h)?,
        i18n::t("b.pin.historyBroken")
    );
    let picture = Picture::Image(Frame {
        rgba,
        w: closed.w,
        h: closed.h,
    });
    let (view, rect, old_monitor) = (
        View {
            folded: false,
            ..closed.view.clone()
        },
        closed.rect,
        closed.monitor,
    );
    let owner = app.clone();
    native_window::on_main(app, move || {
        let screens = capture::monitors()?;
        let monitor = native_window::near_monitor(
            &screens,
            (rect.x + rect.w as i32 / 2, rect.y + rect.h as i32 / 2),
        )
        .context(i18n::t("b.pin.noMonitor"))?;
        let rect = if screens
            .iter()
            .any(|m| m.bounds.intersection(rect).is_some())
        {
            rect
        } else {
            near_cursor(
                monitor,
                (f64::from(rect.w) * old_monitor.pixel_per_unit).round() as u32,
                (f64::from(rect.h) * old_monitor.pixel_per_unit).round() as u32,
                input::cursor_pos(),
            )
        };
        open(&owner, picture, view, rect, monitor)
    })
}

// Keep WebView2's drawing surface stationary. Win32 clips visible pixels and input
// to the image, so a wheel step never moves an already-composited old image.
#[cfg(windows)]
fn desktop_frame() -> Rect {
    use windows::Win32::UI::WindowsAndMessaging::*;
    unsafe {
        Rect {
            x: GetSystemMetrics(SM_XVIRTUALSCREEN),
            y: GetSystemMetrics(SM_YVIRTUALSCREEN),
            w: GetSystemMetrics(SM_CXVIRTUALSCREEN) as u32,
            h: GetSystemMetrics(SM_CYVIRTUALSCREEN) as u32,
        }
    }
}

fn set_picture_rect(window: &WebviewWindow, rect: Rect) -> Result<()> {
    #[cfg(windows)]
    {
        use windows::Win32::Graphics::Gdi::{CreateRectRgn, DeleteObject, SetWindowRgn};
        let host = native_window::frame(window)?;
        let hwnd = windows::Win32::Foundation::HWND(window.hwnd()?.0);
        unsafe {
            let region = CreateRectRgn(
                rect.x - host.x,
                rect.y - host.y,
                rect.right() - host.x,
                rect.bottom() - host.y,
            );
            ensure!(!region.is_invalid(), "CreateRectRgn failed");
            if SetWindowRgn(hwnd, Some(region), true) == 0 {
                // Windows owns the region only after a successful call.
                let _ = DeleteObject(region.into());
                anyhow::bail!("SetWindowRgn failed");
            }
        }
        Ok(())
    }
    #[cfg(not(windows))]
    native_window::set_frame(window, rect)
}

fn open(app: &AppHandle, picture: Picture, view: View, rect: Rect, monitor: Monitor) -> Result<()> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    change(app, |pins| {
        ensure!(pins.open.len() < LIMIT, i18n::t("b.pin.limit"));
        pins.open.insert(
            id,
            Pin {
                picture,
                view,
                rect,
                monitor,
                ready: false,
                closing: false,
                toolbar: None,
            },
        );
        Ok(())
    })?;
    let result = (|| -> Result<()> {
        let window = WebviewWindowBuilder::new(app, label(id), WebviewUrl::App("pin.html".into()))
            .title(title())
            .visible(false)
            .transparent(true)
            .decorations(false)
            // Windows adds a native outline with the shadow; the webview draws the edge.
            .shadow(!cfg!(windows))
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .build()?;
        native_window::configure(&window, Level::Floating)?;
        #[cfg(windows)]
        native_window::set_frame(&window, desktop_frame())?;
        set_picture_rect(&window, rect)?;
        Ok(())
    })();
    if result.is_err() {
        change(app, |pins| {
            pins.open.remove(&id);
            Ok(())
        })?;
        if let Some(window) = app.get_webview_window(&label(id)) {
            let _ = window.destroy();
        }
    } else {
        let owner = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_secs(10));
            let abandoned = change(&owner, |pins| {
                if pins.open.get(&id).is_some_and(|pin| !pin.ready) {
                    pins.open.remove(&id);
                    return Ok(true);
                }
                Ok(false)
            })
            .unwrap_or(false);
            if abandoned {
                if let Some(window) = owner.get_webview_window(&label(id)) {
                    let _ = window.destroy();
                }
                crate::engine::toast(&owner, i18n::t("b.pin.loadTimeout"));
            }
        });
    }
    result
}

#[derive(Serialize)]
pub struct Init {
    host: Option<Rect>,
    url: Option<String>,
    text: Option<String>,
    rtf: Option<Vec<u8>>,
    view: View,
    rect: Rect,
    monitor: Monitor,
}

#[tauri::command]
pub fn pin_init(window: WebviewWindow) -> Result<Init, String> {
    (|| -> Result<_> {
        let id = id(&window)?;
        change(window.app_handle(), |pins| {
            let pin = pins.open.get(&id).context(i18n::t("b.pin.closed"))?;
            let (url, text, rtf) = match &pin.picture {
                Picture::Image(_) => (Some(image_io::url(&format!("pin/{id}"))), None, None),
                Picture::Text { text, rtf } => (None, Some(text.clone()), rtf.clone()),
            };
            Ok(Init {
                host: if cfg!(windows) {
                    Some(native_window::frame(&window)?)
                } else {
                    None
                },
                url,
                text,
                rtf,
                view: pin.view.clone(),
                rect: pin.rect,
                monitor: pin.monitor,
            })
        })
    })()
    .map_err(|e| e.to_string())
}

pub fn protocol_frame(
    app: &AppHandle,
    label: &str,
    path: &str,
) -> Option<tauri::http::Response<Vec<u8>>> {
    let id = label.strip_prefix("pin-")?.parse::<u32>().ok()?;
    if path != format!("/pin/{id}") {
        return None;
    }
    change(app, |pins| {
        let frame = match &pins.open.get(&id).context(i18n::t("b.pin.closed"))?.picture {
            Picture::Image(frame) => frame,
            Picture::Text { .. } => anyhow::bail!("贴图尚未光栅化"),
        };
        Ok(image_io::frame_response(frame))
    })
    .ok()
}

#[tauri::command]
pub async fn pin_ready(window: WebviewWindow) -> Result<(), String> {
    let id = id(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        change(&owner, |pins| {
            pins.open
                .get_mut(&id)
                .context(i18n::t("b.pin.closed"))?
                .ready = true;
            pins.focused = Some(id);
            Ok(())
        })?;
        window.show()?;
        native_window::configure(&window, Level::Floating)?;
        native_window::foreground(&window)?;
        refresh(&owner)
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pin_text_image(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<Rect, String> {
    let id = id(&window).map_err(|e| e.to_string())?;
    let upload = Upload::parse(request).map_err(|e| e.to_string())?;
    upload.rgba().map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        let rect = change(&owner, |pins| {
            let pin = pins.open.get_mut(&id).context(i18n::t("b.pin.closed"))?;
            ensure!(
                matches!(pin.picture, Picture::Text { .. }),
                "贴图已经初始化"
            );
            let (w, h) = (upload.meta.w, upload.meta.h);
            pin.picture = Picture::Image(Frame {
                rgba: upload.bytes,
                w,
                h,
            });
            pin.rect = near_cursor(pin.monitor, w, h, (pin.rect.x, pin.rect.y));
            Ok(pin.rect)
        })?;
        set_picture_rect(&window, rect)?;
        Ok(rect)
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pin_update(
    window: WebviewWindow,
    view: View,
    rect: Option<image_io::WireRect>,
    toolbar: Option<serde_json::Value>,
) -> Result<(), String> {
    let id = id(&window).map_err(|e| e.to_string())?;
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        ensure!(
            view.zoom.is_finite() && (0.125..=4.0).contains(&view.zoom) && view.alpha >= 50,
            "无效的贴图状态"
        );
        let rect = rect.map(Rect::from);
        change(&owner, |pins| {
            let pin = pins
                .open
                .get_mut(&id)
                .filter(|pin| !pin.closing)
                .context(i18n::t("b.pin.closed"))?;
            if let Some(rect) = rect {
                validate_image(rect.w, rect.h)?;
                pin.rect = rect;
            }
            pin.view = view;
            pin.toolbar = toolbar;
            Ok(())
        })?;
        if let Some(rect) = rect {
            set_picture_rect(&window, rect)?;
        }
        refresh(&owner)
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn pin_export(
    window: WebviewWindow,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    id(&window).map_err(|e| e.to_string())?;
    let upload = Upload::parse(request).map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || -> Result<()> {
        match upload.meta.action.as_str() {
            "copy" => image_io::copy(&window, &upload),
            "save" => image_io::save(&window, &upload).map(|_| ()),
            _ => anyhow::bail!("未知贴图操作"),
        }
    })
    .await
    .map_err(|e| e.to_string())?
    .map_err(|e| e.to_string())
}

fn add_history(pins: &mut Pins, order: u64, closed: History) {
    pins.history.insert(order, closed);
    while pins.history.len() > LIMIT {
        pins.history.pop_first();
    }
}

#[tauri::command]
pub fn pin_close(window: WebviewWindow) -> Result<(), String> {
    let id = id(&window).map_err(|e| e.to_string())?;
    change(window.app_handle(), |pins| {
        pins.open
            .get_mut(&id)
            .context(i18n::t("b.pin.closed"))?
            .closing = true;
        Ok(())
    })
    .map_err(|e| e.to_string())?;
    window.destroy().map_err(|e| e.to_string())
}

pub fn on_destroyed(app: &AppHandle, name: &str) {
    if name == TOOLBAR {
        let _ = change(app, |pins| {
            pins.toolbar_ready = false;
            pins.toolbar_rect = None;
            Ok(())
        });
        update_guard(app);
        return;
    }
    let Some(id) = name
        .strip_prefix("pin-")
        .and_then(|id| id.parse::<u32>().ok())
    else {
        return;
    };
    let entry = change(app, |pins| {
        if pins.focused == Some(id) {
            pins.focused = None;
        }
        let Some(Pin {
            picture: Picture::Image(frame),
            rect,
            view,
            monitor,
            ready: true,
            ..
        }) = pins.open.remove(&id)
        else {
            return Ok(None);
        };
        if pins.history_dir.is_none() {
            pins.history_dir = Some(
                tempfile::Builder::new()
                    .prefix("nextgestures-pins-")
                    .tempdir()?,
            );
        }
        let file = tempfile::NamedTempFile::new_in(pins.history_dir.as_ref().unwrap().path())?;
        let (send, receive) = mpsc::channel();
        pins.close_order += 1;
        add_history(pins, pins.close_order, History::Pending(receive));
        Ok(Some((frame, rect, view, monitor, file, send)))
    });
    let _ = refresh(app);
    match entry {
        Ok(Some((frame, rect, view, monitor, mut file, send))) => {
            std::thread::spawn(move || {
                let save = (|| -> Result<Closed> {
                    file.write_all(&frame.rgba)?;
                    let rect = unfolded_rect(rect, &view, &frame, monitor);
                    Ok(Closed {
                        original: file,
                        w: frame.w,
                        h: frame.h,
                        rect,
                        view,
                        monitor,
                    })
                })();
                if let Err(error) = &save {
                    log::warn!("保存贴图历史失败：{error:#}");
                }
                let _ = send.send(save);
            });
        }
        Err(error) => log::warn!("保存贴图历史失败：{error:#}"),
        Ok(None) => {}
    }
}

pub fn discard_history(app: &AppHandle) {
    let _ = change(app, |pins| {
        pins.history.clear();
        pins.history_dir.take();
        Ok(())
    });
}

fn unfolded_rect(rect: Rect, view: &View, frame: &Frame, monitor: Monitor) -> Rect {
    if !view.folded {
        return rect;
    }
    let w = (f64::from(frame.w) * view.zoom / monitor.pixel_per_unit)
        .round()
        .max(1.0) as u32;
    let h = (f64::from(frame.h) * view.zoom / monitor.pixel_per_unit)
        .round()
        .max(1.0) as u32;
    Rect {
        x: rect.x + (rect.w as i32 - w as i32) / 2,
        y: rect.y + (rect.h as i32 - h as i32) / 2,
        w,
        h,
    }
}

pub fn on_event(window: &tauri::Window, event: &tauri::WindowEvent) {
    let app = window.app_handle();
    let Some(id) = window
        .label()
        .strip_prefix("pin-")
        .and_then(|id| id.parse::<u32>().ok())
    else {
        return;
    };
    match event {
        #[cfg(not(windows))]
        tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) => {
            let Some(window) = app.get_webview_window(window.label()) else {
                return;
            };
            if let Ok(rect) = native_window::frame(&window) {
                let _ = change(app, |pins| {
                    if let Some(pin) = pins.open.get_mut(&id) {
                        pin.rect = rect;
                    }
                    Ok(())
                });
                let _ = window.app_handle().emit_to(
                    tauri::EventTarget::webview_window(window.label()),
                    "pin:frame",
                    rect,
                );
                let _ = refresh(app);
            }
        }
        tauri::WindowEvent::Focused(focused) => {
            let owner = app.clone();
            let focused = *focused;
            let _ = app.run_on_main_thread(move || {
                let _ = change(&owner, |pins| {
                    let toolbar_key = owner
                        .get_webview_window(TOOLBAR)
                        .is_some_and(|w| w.is_focused().unwrap_or(false));
                    if focused {
                        pins.focused = Some(id);
                    } else if pins.focused == Some(id) && !toolbar_key {
                        pins.focused = None;
                    }
                    Ok(())
                });
                let selected = change(&owner, |pins| Ok(pins.focused == Some(id))).unwrap_or(false);
                let _ = owner.emit_to(label(id), "pin:focus", selected);
                let _ = refresh(&owner);
            });
        }
        _ => {}
    }
}

#[derive(Clone, Serialize)]
pub struct ToolbarPayload {
    id: u32,
    state: serde_json::Value,
    scale: f64,
}

/// 贴图工具栏的 CSS 尺寸，必须和前端 toolbarSize('pin') 一致（src/toolbar/layout.test.ts 会核对），
/// 窗口比工具栏窄时右边会被切掉一截。
pub const TOOLBAR_CSS_SIZE: (f64, f64) = (380.0, 74.0);

fn toolbar_position(pin: Rect, work: Rect, dpi: f64) -> (Rect, f64) {
    let (css_w, css_h) = TOOLBAR_CSS_SIZE;
    let scale = dpi.min(((f64::from(work.w) - 16.0) / css_w).max(0.1));
    let w = (css_w * scale).round() as u32;
    let h = (css_h * scale).round() as u32;
    let gap = (8.0 * scale).round() as i32;
    let x = (pin.x + (pin.w as i32 - w as i32) / 2)
        .clamp(work.x, (work.right() - w as i32).max(work.x));
    let bottom = pin.bottom() + gap;
    let y = if bottom + h as i32 <= work.bottom() {
        bottom
    } else {
        pin.y - gap - h as i32
    }
    .clamp(work.y, (work.bottom() - h as i32).max(work.y));
    (Rect { x, y, w, h }, scale / dpi)
}

fn update_guard(app: &AppHandle) {
    let _ = change(app, |pins| {
        let mut rects = pins
            .open
            .values()
            .filter(|pin| pin.ready)
            .map(|pin| pin.rect)
            .collect::<Vec<_>>();
        rects.extend(pins.toolbar_rect);
        input_guard::set_native_input_rects(rects);
        Ok(())
    });
}

fn refresh(app: &AppHandle) -> Result<()> {
    let state = change(app, |pins| {
        Ok((|| {
            let id = pins.focused?;
            let pin = pins.open.get(&id)?;
            let toolbar = pin.toolbar.clone()?;
            (pin.ready && !pin.view.folded && !pin.closing).then_some((id, pin.rect, toolbar))
        })())
    })?;
    let toolbar = app.get_webview_window(TOOLBAR);
    if let Some((id, pin, state)) = state {
        let monitor = native_window::near_monitor(
            &capture::monitors()?,
            (pin.x + pin.w as i32 / 2, pin.y + pin.h as i32 / 2),
        )
        .context(i18n::t("b.pin.noMonitor"))?;
        let (rect, scale) = toolbar_position(pin, monitor.work, monitor.css_scale);
        let window = if let Some(window) = toolbar {
            window
        } else {
            WebviewWindowBuilder::new(app, TOOLBAR, WebviewUrl::App("toolbar.html".into()))
                .title(i18n::t("b.pin.toolbarTitle"))
                .visible(false)
                .focused(false)
                .focusable(false)
                .transparent(true)
                .decorations(false)
                .shadow(false)
                .always_on_top(true)
                .skip_taskbar(true)
                .resizable(false)
                .build()?
        };
        native_window::configure(&window, Level::NonActivating)?;
        native_window::set_frame(&window, rect)?;
        if change(app, |pins| Ok(pins.toolbar_ready))? {
            window.emit("toolbar:state", ToolbarPayload { id, state, scale })?;
            window.show()?;
            native_window::configure(&window, Level::NonActivating)?;
            change(app, |pins| {
                pins.toolbar_rect = Some(rect);
                Ok(())
            })?;
        }
    } else {
        if let Some(window) = toolbar {
            window.hide()?;
        }
        change(app, |pins| {
            pins.toolbar_rect = None;
            Ok(())
        })?;
    }
    update_guard(app);
    Ok(())
}

#[tauri::command]
pub async fn toolbar_ready(window: WebviewWindow) -> Result<(), String> {
    if window.label() != TOOLBAR {
        return Err("无效的贴图工具栏".into());
    }
    let app = window.app_handle().clone();
    let owner = app.clone();
    native_window::on_main(&app, move || {
        change(&owner, |pins| {
            pins.toolbar_ready = true;
            Ok(())
        })?;
        refresh(&owner)
    })
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn toolbar_command(window: WebviewWindow, pin_id: u32, command: String) -> Result<(), String> {
    if window.label() != TOOLBAR {
        return Err("无效的贴图工具栏".into());
    }
    let owner = window.app_handle();
    let selected = change(owner, |pins| {
        Ok(pins.focused == Some(pin_id) && pins.toolbar_rect.is_some())
    })
    .map_err(|e| e.to_string())?;
    if selected {
        owner
            .emit_to(label(pin_id), "toolbar:command", command)
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn toolbar_flips_above_taskbar_and_stays_on_negative_coordinate_monitor() {
        let work = Rect {
            x: -1920,
            y: -200,
            w: 1920,
            h: 1000,
        };
        let pin = Rect {
            x: -1920,
            y: 650,
            w: 200,
            h: 120,
        };
        let (placed, scale) = toolbar_position(pin, work, 1.25);
        assert_eq!(placed.x, work.x);
        assert_eq!(placed.bottom(), 640);
        assert_eq!(placed.intersection(work), Some(placed));
        assert_eq!(scale, 1.0);
    }

    #[test]
    fn history_evicts_oldest_even_if_disk_writes_finish_out_of_order() {
        let mut pins = Pins::default();
        for order in (0..24).rev() {
            let (_, waiting) = mpsc::channel();
            add_history(&mut pins, order, History::Pending(waiting));
        }
        assert_eq!(pins.history.len(), LIMIT);
        assert_eq!(pins.history.pop_last().map(|(order, _)| order), Some(23));
        assert_eq!(pins.history.pop_first().map(|(order, _)| order), Some(4));
    }
}
