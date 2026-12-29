//! Binary IPC avoids expanding recordings into JSON arrays or base64 strings.
use super::{Backend, checked, network, notify};
use reqwest::blocking::Body;
use serde::{Deserialize, Serialize};
use std::io::{self, Cursor, Read};
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, Ordering},
};
use std::time::Duration;
use tauri::{Emitter, Manager, WebviewWindow, ipc};

pub(super) const MAX_BYTES: usize = 30 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Attachment {
    id: i64,
    name: String,
    mime: String,
    size: usize,
    #[serde(default)]
    state: String,
}

#[derive(Default)]
pub struct Upload(Mutex<Option<(String, Arc<AtomicBool>)>>);

pub(super) fn check_window(window: &WebviewWindow) -> Result<(), String> {
    if window.label() != crate::settings_window::LABEL {
        return Err("Invalid window".into());
    }
    Ok(())
}

struct Progress {
    body: Cursor<Vec<u8>>,
    id: String,
    cancelled: Arc<AtomicBool>,
    window: WebviewWindow,
    percent: u64,
}

impl Read for Progress {
    fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
        if self.cancelled.load(Ordering::Relaxed) {
            return Err(io::Error::other("cancelled"));
        }
        let n = self.body.read(buf)?;
        let percent = self.body.position() * 100 / self.body.get_ref().len() as u64;
        if percent != self.percent {
            self.percent = percent;
            let _ = self.window.emit("feedback:progress", (&self.id, percent));
        }
        Ok(n)
    }
}

#[tauri::command]
pub fn feedback_cancel(window: WebviewWindow, id: String) -> Result<(), String> {
    check_window(&window)?;
    let upload = window.state::<Upload>();
    if let Some((active, flag)) = &*upload.0.lock().unwrap()
        && *active == id
    {
        flag.store(true, Ordering::Relaxed);
    }
    Ok(())
}

fn check_form(content_type: &str, id: &str) -> Result<(), String> {
    let boundary = content_type
        .strip_prefix("multipart/form-data; boundary=")
        .unwrap_or("");
    if !(1..=70).contains(&boundary.len())
        || !boundary
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
        || id.len() != 32
        || !id.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("invalid_media".into());
    }
    Ok(())
}

#[tauri::command]
pub async fn feedback_upload(
    window: WebviewWindow,
    request: ipc::Request<'_>,
) -> Result<i64, String> {
    check_window(&window)?;
    let ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalid_media".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_BYTES + 128 * 1024 {
        return Err("invalid_media".into());
    }
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .unwrap_or("")
            .to_owned()
    };
    let content_type = header("x-ng-form");
    let id = header("x-ng-id");
    check_form(&content_type, &id)?;
    let len = bytes.len() as u64;
    let flag = Arc::new(AtomicBool::new(false));
    let app = window.app_handle().clone();
    let upload = app.state::<Upload>();
    {
        let mut active = upload.0.lock().unwrap();
        if active.is_some() {
            return Err("busy".into());
        }
        *active = Some((id.clone(), flag.clone()));
    }
    let progress = Progress {
        body: Cursor::new(bytes.clone()),
        id: id.clone(),
        cancelled: flag.clone(),
        window,
        percent: 0,
    };
    let started = std::time::Instant::now();
    let trace = move |reason: &'static str, status: u16| {
        let ms = started.elapsed().as_millis() as u64;
        log::info!("feedback upload: {reason} bytes={len} ms={ms} status={status}");
        gesture_platform::diagnostics::record(gesture_platform::diagnostics::Event::Upload {
            reason, bytes: len, ms, status,
        });
    };
    trace("start", 0);
    let handle = app.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let backend = handle.state::<Backend>();
        let url = format!("{}/api/feedback/media", Backend::base(&handle)?);
        let response = backend
            .headers(backend.client.post(url))
            .header("Content-Type", content_type)
            .header("Idempotency-Key", id)
            .timeout(TIMEOUT)
            .body(Body::sized(progress, len))
            .send()
            .map_err(|e| {
                if flag.load(Ordering::Relaxed) {
                    trace("cancelled", 0);
                    return String::from("cancelled");
                }
                let reason = if e.is_timeout() {
                    "timeout"
                } else if e.is_connect() {
                    "upload_connect"
                } else {
                    "upload_interrupted"
                };
                trace(reason, 0);
                log::warn!("feedback upload: {:?}", e.without_url());
                reason.to_string()
            })?;
        trace("response", response.status().as_u16());
        match response.status().as_u16() {
            404 | 405 | 503 => return Err("media_unavailable".into()),
            413 | 415 | 422 => return Err("invalid_media".into()),
            _ => {}
        }
        #[derive(Deserialize)]
        struct Receipt {
            id: i64,
        }
        let receipt = checked(response)?.json::<Receipt>().map_err(network)?;
        if receipt.id <= 0 {
            return Err("invalid_response".to_string());
        }
        notify::authorize();
        Ok(receipt.id)
    })
    .await;
    upload.0.lock().unwrap().take();
    let result = result.map_err(|e| e.to_string()).and_then(|value| value);
    trace(if result.is_ok() { "complete" } else { "failed" }, 0);
    result
}

#[tauri::command]
pub async fn feedback_attachment(
    window: WebviewWindow,
    id: i64,
    size: usize,
    mime: String,
) -> Result<ipc::Response, String> {
    check_window(&window)?;
    tauri::async_runtime::spawn_blocking(move || {
        let backend = window.state::<Backend>();
        let base = Backend::base(window.app_handle())?;
        let url = format!("{base}/api/feedback/media/{id}");
        let response = backend
            .headers(backend.client.get(url))
            .timeout(TIMEOUT)
            .send()
            .map_err(network)?;
        let response = checked(response)?;
        let mut data = Vec::new();
        response
            .take(MAX_BYTES as u64 + 1)
            .read_to_end(&mut data)
            .map_err(|e| e.to_string())?;
        if data.len() > MAX_BYTES || data.len() != size || !matches_type(&data, &mime) {
            return Err("invalid_media".into());
        }
        Ok(ipc::Response::new(data))
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 服务端只提供重新编码的 JPEG、MP4 和 M4A，其它内容一律不显示
fn matches_type(data: &[u8], mime: &str) -> bool {
    match mime.split('/').next().unwrap_or("") {
        "image" => data.starts_with(b"\xff\xd8\xff"),
        "video" | "audio" => data.get(4..8) == Some(b"ftyp"),
        _ => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn shows_only_processed_copies() {
        assert!(matches_type(b"\xff\xd8\xff\xe0", "image/jpeg"));
        assert!(matches_type(b"\0\0\0\x20ftypisom", "video/mp4"));
        assert!(!matches_type(b"\x89PNG", "image/png"));
        assert!(!matches_type(b"\xff\xd8\xff\xe0", "video/mp4"));
        assert!(!matches_type(b"<html>", "image/jpeg"));
        assert!(!matches_type(b"", "audio/mp4"));
    }
    #[test]
    fn accepts_webkit_forms_only_with_valid_retry_keys() {
        let id = "0123456789abcdef0123456789abcdef";
        let form = "multipart/form-data; boundary=----WebKitFormBoundaryabc123";
        assert!(check_form(form, id).is_ok());
        assert!(check_form(form, "x").is_err());
        assert!(check_form("application/json", id).is_err());
        assert!(check_form(&format!("{form}\r\nxx"), id).is_err());
    }
}
