use crate::i18n;
use anyhow::{Context, Result, ensure};
use gesture_platform::capture::{Frame, Rect, validate_image};
use serde::Deserialize;
use tauri::{WebviewWindow, http, ipc};
use tauri_plugin_dialog::DialogExt;

const MAX_METADATA: usize = 8 * 1024 * 1024;

#[derive(Clone, Copy, Deserialize)]
pub struct WireRect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

impl From<WireRect> for Rect {
    fn from(rect: WireRect) -> Self {
        Self {
            x: rect.x,
            y: rect.y,
            w: rect.w,
            h: rect.h,
        }
    }
}

#[derive(Deserialize)]
pub struct Metadata {
    pub action: String,
    pub rect: Option<WireRect>,
    pub w: u32,
    pub h: u32,
    #[serde(default)]
    pub shapes: Vec<serde_json::Value>,
}

pub struct Upload {
    pub meta: Metadata,
    pub bytes: Vec<u8>,
}

impl Upload {
    pub fn parse(request: ipc::Request<'_>) -> Result<Self> {
        let ipc::InvokeBody::Raw(bytes) = request.body() else {
            anyhow::bail!(i18n::t("b.img.needBinary"))
        };
        let prefix = bytes
            .get(..4)
            .context(i18n::t("b.img.noMeta"))?
            .try_into()?;
        let length = u32::from_le_bytes(prefix) as usize;
        ensure!(length <= MAX_METADATA, i18n::t("b.img.metaTooBig"));
        let meta = serde_json::from_slice(
            bytes
                .get(4..4 + length)
                .context(i18n::t("b.img.metaIncomplete"))?,
        )?;
        Ok(Self {
            meta,
            bytes: bytes[4 + length..].to_vec(),
        })
    }

    pub fn rgba(&self) -> Result<&[u8]> {
        ensure!(
            self.bytes.len() == validate_image(self.meta.w, self.meta.h)?,
            i18n::t("b.pin.badPixels")
        );
        Ok(&self.bytes)
    }
}

pub fn url(path: &str) -> String {
    if cfg!(windows) {
        format!("http://ngcap.localhost/{path}")
    } else {
        format!("ngcap://localhost/{path}")
    }
}

pub fn frame_response(frame: &Frame) -> http::Response<Vec<u8>> {
    http::Response::builder()
        .header("Access-Control-Allow-Origin", "*")
        .header(
            "Access-Control-Expose-Headers",
            "X-Width, X-Height, X-Format",
        )
        .header("Cache-Control", "no-store")
        .header("Content-Type", "application/octet-stream")
        .header("X-Width", frame.w)
        .header("X-Height", frame.h)
        .header("X-Format", "rgba")
        .body(frame.rgba.clone())
        .expect("valid image response")
}

pub fn copy(window: &WebviewWindow, upload: &Upload) -> Result<()> {
    let mut rgba = upload.rgba()?.to_vec();
    for pixel in rgba.as_chunks_mut::<4>().0 {
        pixel[3] = 255;
    }
    let (w, h) = (upload.meta.w as i32, upload.meta.h as i32);
    #[cfg(windows)]
    {
        use windows::Win32::Foundation::HWND;
        gesture_platform::clipboard::set_image_rgba(HWND(window.hwnd()?.0), w, h, &rgba)
    }
    #[cfg(target_os = "macos")]
    {
        let _ = window;
        gesture_platform::clipboard::set_image_rgba(w, h, &rgba)
    }
}

pub fn save(window: &WebviewWindow, upload: &Upload) -> Result<bool> {
    use std::io::Write;
    ensure!(
        upload.bytes.starts_with(b"\x89PNG\r\n\x1a\n"),
        i18n::t("b.img.encodeFailed")
    );
    let name = chrono::Local::now()
        .format("NextGestures_%Y-%m-%d_%H-%M-%S.png")
        .to_string();
    let Some(path) = window
        .dialog()
        .file()
        .set_parent(window)
        .add_filter(i18n::t("b.img.pngFilter"), &["png"])
        .set_file_name(name)
        .blocking_save_file()
    else {
        return Ok(false);
    };
    let path = path.into_path()?;
    let dir = path.parent().context(i18n::t("b.img.badPath"))?;
    let mut output = tempfile::NamedTempFile::new_in(dir)?;
    output.write_all(&upload.bytes)?;
    output.as_file().sync_all()?;
    output.persist(path)?;
    Ok(true)
}
