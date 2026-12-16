//! Screen geometry and capture use desktop units: Win32 pixels or macOS points.
use serde::Serialize;

#[cfg(target_os = "macos")]
#[path = "capture/mac.rs"]
mod backend;
#[cfg(windows)]
#[path = "capture/win.rs"]
mod backend;
#[cfg(target_os = "macos")]
pub use backend::capture_excluding;
pub use backend::{capture, elements, monitors, windows};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

impl Rect {
    pub fn from_edges(left: i32, top: i32, right: i32, bottom: i32) -> Option<Self> {
        Some(Self {
            x: left,
            y: top,
            w: u32::try_from(right.checked_sub(left)?)
                .ok()
                .filter(|w| *w > 0)?,
            h: u32::try_from(bottom.checked_sub(top)?)
                .ok()
                .filter(|h| *h > 0)?,
        })
    }

    pub fn right(self) -> i32 {
        self.x.saturating_add_unsigned(self.w)
    }

    pub fn bottom(self) -> i32 {
        self.y.saturating_add_unsigned(self.h)
    }

    pub fn contains(self, (x, y): (i32, i32)) -> bool {
        (self.x..self.right()).contains(&x) && (self.y..self.bottom()).contains(&y)
    }

    pub fn intersection(self, other: Self) -> Option<Self> {
        Self::from_edges(
            self.x.max(other.x),
            self.y.max(other.y),
            self.right().min(other.right()),
            self.bottom().min(other.bottom()),
        )
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Monitor {
    pub id: u32,
    pub bounds: Rect,
    pub work: Rect,
    pub pixel_per_unit: f64,
    pub css_scale: f64,
}

#[derive(Clone, Copy, Serialize)]
pub struct WindowBounds {
    pub id: usize,
    pub rect: Rect,
    pub pid: u32,
}

#[derive(Clone, Copy, Serialize)]
pub struct Element {
    pub rect: Rect,
    pub priority: u8,
}

pub struct Frame {
    pub rgba: Vec<u8>,
    pub w: u32,
    pub h: u32,
}

pub fn validate_image(w: u32, h: u32) -> anyhow::Result<usize> {
    anyhow::ensure!(
        w > 0
            && h > 0
            && w <= 16_384
            && h <= 16_384
            && u64::from(w) * u64::from(h) <= 32 * 1024 * 1024,
        "图片过大或尺寸无效"
    );
    Ok(w as usize * h as usize * 4)
}
