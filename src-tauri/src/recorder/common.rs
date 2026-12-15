use anyhow::{Context, Result, bail, ensure};
use gesture_platform::capture::Rect;
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::time::{Duration, Instant};

use super::{Area, backend};
use crate::i18n;

pub(super) const DEFAULT_FPS: u32 = 30;
pub(super) const FRAME_RATES: [u32; 5] = [15, 24, 30, 60, 120];
pub(super) const GIF_PERIOD: i64 = 1_000_000;

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Resolution {
    Hd,
    FullHd,
    #[default]
    Original,
}

impl Resolution {
    fn dimensions(self, width: u32, height: u32) -> (u32, u32) {
        let (mut max_width, mut max_height) = match self {
            Self::Hd => (1280, 720),
            Self::FullHd => (1920, 1080),
            Self::Original => (4096, 4096),
        };
        if height > width {
            std::mem::swap(&mut max_width, &mut max_height);
        }
        let (width, height) = (f64::from(width), f64::from(height));
        let scale = (f64::from(max_width) / width)
            .min(f64::from(max_height) / height)
            .min(1.0);
        (
            ((width * scale).round() as u32 & !1).max(2),
            ((height * scale).round() as u32 & !1).max(2),
        )
    }
}

#[derive(Clone, Copy, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Quality {
    Hd,
    #[default]
    Ultra,
    NearLossless,
}

impl Quality {
    fn bitrate(self, width: u32, height: u32, fps: u32) -> u32 {
        let (percent, ceiling) = match self {
            Self::Hd => (14, 60_000_000),
            Self::Ultra => (25, 100_000_000),
            Self::NearLossless => (50, 180_000_000),
        };
        (u64::from(width) * u64::from(height) * u64::from(fps) * percent / 100)
            .clamp(750_000, ceiling) as u32
    }
}

pub(super) struct CaptureSpec {
    pub rect: Rect,
    #[cfg(target_os = "macos")]
    pub display_rect: Rect,
    #[cfg(target_os = "macos")]
    pub display_id: u32,
    #[cfg(target_os = "macos")]
    pub exclude: [u32; 2],
    pub out_w: u32,
    pub out_h: u32,
    pub fps: u32,
    pub bitrate: u32,
    /// 把鼠标指针录进画面
    pub cursor: bool,
    /// 录制系统声音（仅 Windows）
    #[cfg(windows)]
    pub audio: bool,
}

impl CaptureSpec {
    pub fn new(
        area: &Area,
        resolution: Resolution,
        quality: Quality,
        fps: u32,
        exclude: [u32; 2],
    ) -> Result<Self> {
        #[cfg(windows)]
        let _ = exclude;
        let even_pixels =
            |units| ((units as f64 * area.monitor.pixel_per_unit).round() as u32) & !1;
        let (out_w, out_h) =
            resolution.dimensions(even_pixels(area.rect.w), even_pixels(area.rect.h));
        ensure!(out_w >= 16 && out_h >= 16, i18n::t("b.rec.tooSmallOutput"));
        Ok(Self {
            rect: area.rect,
            #[cfg(target_os = "macos")]
            display_rect: area.monitor.bounds,
            #[cfg(target_os = "macos")]
            display_id: area.monitor.id,
            #[cfg(target_os = "macos")]
            exclude,
            out_w,
            out_h,
            fps,
            bitrate: quality.bitrate(out_w, out_h, fps),
            cursor: false,
            #[cfg(windows)]
            audio: false,
        })
    }
}

pub(super) enum Command {
    Stop,
    Cancel,
}

pub(super) struct FrameClock {
    clock: Instant,
    index: u64,
    frames: u64,
    fps: u64,
}

pub(super) struct FrameStep {
    pub end: i64,
    #[cfg_attr(windows, allow(dead_code))]
    pub duration: i64,
    pub last: bool,
}

impl FrameClock {
    pub fn new(fps: u32) -> Self {
        Self {
            clock: Instant::now(),
            index: 0,
            frames: 1,
            fps: u64::from(fps),
        }
    }

    fn at(&self, index: u64) -> Duration {
        Duration::from_nanos(index * 1_000_000_000 / self.fps)
    }

    pub fn next(&mut self, command: &Receiver<Command>) -> Result<FrameStep> {
        let until = self.clock + self.at(self.index + 1);
        let start = (self.at(self.index).as_nanos() / 100) as i64;
        let last = match command.recv_timeout(until.saturating_duration_since(Instant::now())) {
            Ok(Command::Stop) => true,
            Ok(Command::Cancel) | Err(RecvTimeoutError::Disconnected) => {
                bail!(i18n::t("b.rec.cancelled"))
            }
            Err(RecvTimeoutError::Timeout) => false,
        };
        // Hold the previous frame when capture or encoding falls behind the original time grid.
        let elapsed = self.clock.elapsed().as_nanos();
        let end = if last {
            elapsed.max(self.at(self.index + 1).as_nanos())
        } else {
            let next =
                ((elapsed * u128::from(self.fps) / 1_000_000_000) as u64).max(self.index + 1);
            self.index = next;
            self.frames += 1;
            self.at(next).as_nanos()
        };
        let end = (end / 100) as i64;
        Ok(FrameStep {
            end,
            duration: end - start,
            last,
        })
    }

    pub fn log(&self, width: u32, height: u32) {
        log::info!(
            "录屏 {width}×{height}，目标 {} FPS，实际平均 {:.1} FPS",
            self.fps,
            self.frames as f64 / self.clock.elapsed().as_secs_f64()
        );
    }
}

pub(super) fn toolbar_position(
    region: Rect,
    work: Rect,
    width: i32,
    height: i32,
    gap: i32,
) -> (i32, i32) {
    let right = work.x + work.w as i32;
    let bottom = work.y + work.h as i32;
    let region_right = region.x + region.w as i32;
    let region_bottom = region.y + region.h as i32;
    let clamp_x = |x: i32| x.clamp(work.x, (right - width).max(work.x));
    let clamp_y = |y: i32| y.clamp(work.y, (bottom - height).max(work.y));
    let x = clamp_x(region.x + (region.w as i32 - width) / 2);
    if region_bottom + gap + height <= bottom {
        (x, clamp_y(region_bottom + gap))
    } else if region.y - gap - height >= work.y {
        (x, clamp_y(region.y - gap - height))
    } else if region_right + gap + width <= right {
        (clamp_x(region_right + gap), clamp_y(region_bottom - height))
    } else if region.x - gap - width >= work.x {
        (
            clamp_x(region.x - gap - width),
            clamp_y(region_bottom - height),
        )
    } else {
        (x, clamp_y(region_bottom - height - gap))
    }
}

pub(super) fn save_recording(source: &Path, destination: &Path) -> Result<()> {
    let folder = destination.parent().context(i18n::t("b.rec.noFolder"))?;
    let mut staged =
        tempfile::NamedTempFile::new_in(folder).context(i18n::t("b.rec.tempFailed"))?;
    if source
        .extension()
        .is_none_or(|ext| !ext.eq_ignore_ascii_case("gif"))
        && destination
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("gif"))
    {
        backend::export_gif(source, staged.as_file_mut()).context(i18n::t("b.rec.gifFailed"))?;
    } else {
        std::io::copy(&mut std::fs::File::open(source)?, &mut staged)
            .context(i18n::t("b.rec.mp4WriteFailed"))?;
    }
    staged.as_file().sync_all()?;
    staged
        .persist(destination)
        .context(i18n::t("b.rec.saveFailed"))?;
    Ok(())
}

pub(super) fn gif_dimensions(width: usize, height: usize) -> (usize, usize) {
    // The recording already has the selected resolution.
    (width, height)
}

fn gif_delay(start: i64, end: i64) -> u16 {
    let round = |ticks| (ticks + 50_000) / 100_000;
    // Quantize the timeline boundaries so successive GIF frames do not accumulate
    // the rounding errors of their individual durations.
    (round(end) - round(start)).clamp(2, i64::from(u16::MAX)) as u16
}

pub(super) struct GifExport<'a> {
    encoder: gif::Encoder<&'a mut std::fs::File>,
    size: (u16, u16),
    speed: i32,
    next: i64,
    pending: Option<(i64, gif::Frame<'static>)>,
}

impl<'a> GifExport<'a> {
    pub fn new(destination: &'a mut std::fs::File, width: usize, height: usize) -> Result<Self> {
        let size = (width as u16, height as u16);
        let mut encoder = gif::Encoder::new(destination, size.0, size.1, &[])?;
        encoder.set_repeat(gif::Repeat::Infinite)?;
        Ok(Self {
            encoder,
            size,
            speed: 15,
            next: 0,
            pending: None,
        })
    }

    pub fn set_quality(&mut self, quality: Quality) {
        self.speed = if quality == Quality::Hd { 20 } else { 5 };
    }

    pub fn wants_frame(&self, time: i64) -> bool {
        time >= self.next
    }

    pub fn push(&mut self, time: i64, rgb: &[u8]) -> Result<()> {
        self.write_pending(time)?;
        let frame = gif::Frame::from_rgb_speed(self.size.0, self.size.1, rgb, self.speed);
        self.pending = Some((time, frame));
        self.next = (time / GIF_PERIOD + 1) * GIF_PERIOD;
        Ok(())
    }

    fn write_pending(&mut self, end: i64) -> Result<()> {
        if let Some((start, mut frame)) = self.pending.take() {
            frame.delay = gif_delay(start, end);
            self.encoder.write_frame(&frame)?;
        }
        Ok(())
    }

    pub fn finish(mut self, end: i64) -> Result<()> {
        ensure!(self.pending.is_some(), i18n::t("b.rec.noGifFrames"));
        self.write_pending(end)?;
        self.encoder.into_inner()?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn output_dimensions_rotate_and_never_upscale() {
        assert_eq!(Resolution::Hd.dimensions(2560, 1440), (1280, 720));
        assert_eq!(Resolution::FullHd.dimensions(1440, 2560), (1080, 1920));
        assert_eq!(Resolution::Original.dimensions(501, 309), (500, 308));
    }

    #[test]
    fn bitrate_is_bounded() {
        assert_eq!(Quality::Hd.bitrate(16, 16, 15), 750_000);
        assert_eq!(Quality::NearLossless.bitrate(4096, 4096, 120), 180_000_000);
        assert_eq!(Quality::Hd.bitrate(1920, 1080, 30), 8_709_120);
        assert_eq!(Quality::Ultra.bitrate(1920, 1080, 30), 15_552_000);
        assert_eq!(Quality::NearLossless.bitrate(1920, 1080, 30), 31_104_000);
    }

    #[test]
    fn toolbar_uses_monitor_work_area() {
        let work = Rect {
            x: -1000,
            y: 12,
            w: 1000,
            h: 700,
        };
        let low = Rect {
            x: -800,
            y: 500,
            w: 300,
            h: 210,
        };
        let high = Rect {
            x: -800,
            y: 70,
            w: 300,
            h: 210,
        };
        assert_eq!(toolbar_position(low, work, 290, 42, 8), (-795, 450));
        assert_eq!(toolbar_position(high, work, 290, 42, 8), (-795, 288));
        let full = Rect {
            x: -1000,
            y: 0,
            w: 1000,
            h: 730,
        };
        assert_eq!(toolbar_position(full, work, 290, 42, 8), (-645, 670));
    }

    #[test]
    fn gif_timing_rounds_to_centiseconds() {
        assert_eq!(gif_delay(0, 0), 2);
        assert_eq!(gif_delay(0, 1_049_999), 10);
        assert_eq!(gif_delay(0, 1_050_000), 11);
        assert_eq!(gif_dimensions(1920, 1080), (1920, 1080));
    }

    #[test]
    fn mp4_export_replaces_output_atomically() -> Result<()> {
        let directory = tempfile::tempdir()?;
        let source = directory.path().join("source.mp4");
        let output = directory.path().join("output.mp4");
        std::fs::write(&source, b"source")?;
        std::fs::write(&output, b"old")?;
        save_recording(&source, &output)?;
        assert_eq!(std::fs::read(&output)?, b"source");
        Ok(())
    }
}
