//! 从反馈页直接截图或录屏：先藏起设置窗口，结束后把结果送回输入框。
use std::sync::Mutex;
use std::time::Duration;

use tauri::{AppHandle, Emitter, Manager, WebviewWindow, ipc};

use super::media::{MAX_BYTES, check_window};
use crate::{i18n, settings_window};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    Image,
    Video,
}

#[derive(Default)]
pub struct Grab(Mutex<Slot>);

#[derive(Default)]
struct Slot {
    waiting: Option<Kind>,
    data: Option<Vec<u8>>,
}

impl Slot {
    fn take(&mut self, kind: Kind) -> bool {
        self.waiting.take_if(|w| *w == kind).is_some()
    }
}

pub fn waiting(app: &AppHandle, kind: Kind) -> bool {
    app.state::<Grab>().0.lock().unwrap().waiting == Some(kind)
}

fn reveal(app: &AppHandle) {
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || settings_window::show(&handle));
}

/// 截图或录屏结束但没有结果（取消、失败、改为贴图），把设置窗口放回来
pub fn ended(app: &AppHandle, kind: Kind) {
    if app.state::<Grab>().0.lock().unwrap().take(kind) {
        reveal(app);
    }
}

/// 返回 false 表示这次结果不是给反馈用的，或者太大，调用方按原流程处理
pub fn deliver(app: &AppHandle, kind: Kind, ext: &str, data: Vec<u8>) -> bool {
    if !waiting(app, kind) {
        return false;
    }
    if data.is_empty() || data.len() > MAX_BYTES {
        crate::engine::toast(app, i18n::t("feedback.tooLarge"));
        return false;
    }
    {
        let state = app.state::<Grab>();
        let mut slot = state.0.lock().unwrap();
        if !slot.take(kind) {
            return false;
        }
        slot.data = Some(data);
    }
    reveal(app);
    let mime = match ext {
        "png" => "image/png",
        "gif" => "image/gif",
        _ => "video/mp4",
    };
    let name = chrono::Local::now().format("%Y-%m-%d %H-%M-%S").to_string();
    let _ = app.emit_to(
        settings_window::LABEL,
        "feedback:grabbed",
        (format!("{name}.{ext}"), mime),
    );
    true
}

pub fn encode_png(rgba: &[u8], w: u32, h: u32) -> anyhow::Result<Vec<u8>> {
    let rgb: Vec<u8> = rgba.as_chunks::<4>().0.iter().flat_map(|p| [p[0], p[1], p[2]]).collect();
    let mut out = Vec::new();
    let mut encoder = png::Encoder::new(&mut out, w, h);
    encoder.set_color(png::ColorType::Rgb);
    encoder.set_depth(png::BitDepth::Eight);
    encoder.write_header()?.write_image_data(&rgb)?;
    Ok(out)
}

#[tauri::command]
pub fn feedback_grab(window: WebviewWindow, video: bool) -> Result<(), String> {
    check_window(&window)?;
    let app = window.app_handle().clone();
    let kind = if video { Kind::Video } else { Kind::Image };
    {
        let state = app.state::<Grab>();
        let mut slot = state.0.lock().unwrap();
        slot.waiting = Some(kind);
        slot.data = None;
    }
    // 只隐藏，不走关闭流程，草稿和附件都留在页面里
    window.hide().map_err(|e| e.to_string())?;
    crate::notify_main_visibility(&app, false);
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(300));
        if !crate::capture::start(app.clone(), video) {
            ended(&app, kind);
        }
    });
    Ok(())
}

#[tauri::command]
pub fn feedback_take_grab(window: WebviewWindow) -> Result<ipc::Response, String> {
    check_window(&window)?;
    let data = window.state::<Grab>().0.lock().unwrap().data.take();
    data.map(ipc::Response::new).ok_or_else(|| "invalid_media".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_requested_kind_is_consumed_once() {
        let mut slot = Slot { waiting: Some(Kind::Video), data: None };
        assert!(!slot.take(Kind::Image));
        assert!(slot.take(Kind::Video));
        assert!(!slot.take(Kind::Video));
    }

    #[test]
    fn screenshots_become_opaque_png() {
        let png = encode_png(&[1, 2, 3, 0, 4, 5, 6, 255], 2, 1).unwrap();
        assert!(png.starts_with(b"\x89PNG\r\n\x1a\n"));
        let mut reader = png::Decoder::new(std::io::Cursor::new(png)).read_info().unwrap();
        let mut pixels = vec![0; reader.output_buffer_size().unwrap()];
        reader.next_frame(&mut pixels).unwrap();
        assert_eq!(pixels, [1, 2, 3, 4, 5, 6]);
    }
}
